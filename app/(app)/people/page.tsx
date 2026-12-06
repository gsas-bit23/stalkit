"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useApp } from "@/components/app-state";
import { AvatarMonogram } from "@/components/social/AvatarMonogram";
import { partitionPeople } from "@/components/social/helpers";
import styles from "@/components/social/social.module.css";
import { parseKey } from "@/components/positions";
import { Button, Empty, Field, Gate, PageHeader, short } from "@/components/ui";

type Person = {
  wallet: string;
  display_name: string | null;
  bio: string | null;
  visibility: string;
  following: boolean;
  follows_me: boolean;
};

export default function People() {
  return (
    <div className={`${styles.surface} mx-auto max-w-3xl space-y-6`}>
      <PageHeader
        badge="Social"
        title="People"
        subtitle="Find traders, check who follows you, and open profiles with sign-to-view."
      />
      <Gate social why="Sign in to find and follow other traders.">
        <List />
      </Gate>
    </div>
  );
}

function List() {
  const { get, act, me } = useApp();
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);

  const load = useCallback(async () => {
    setPeople((await get<{ people: Person[] }>(`/api/people?q=${encodeURIComponent(q)}`))?.people ?? []);
  }, [get, q]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const key = parseKey(q)?.toBase58();
  const { following, suggested } = useMemo(() => partitionPeople(people ?? []), [people]);
  const sections = useMemo(
    () =>
      [
        { id: "following", label: "Following", rows: following },
        { id: "suggested", label: "Suggested", rows: suggested },
      ].filter((s) => s.rows.length > 0),
    [following, suggested],
  );

  return (
    <section className={styles.listWell} aria-label="Trader directory">
      <div className="border-b border-line p-4 sm:p-5">
        <Field
          label="Search by name or wallet address"
          placeholder="Name or Solana address…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {people && people.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-dim">
            <span className="font-mono font-medium text-ink">{following.length} following</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-medium text-ink">{suggested.length} suggested</span>
          </div>
        )}
      </div>

      {sections.map((section) => (
        <div key={section.id}>
          <div className={styles.stickyHeader} role="heading" aria-level={2}>
            <span>{section.label}</span>
            <span className="font-mono text-[11px] font-medium text-dim">{section.rows.length}</span>
          </div>
          <ul>
            {section.rows.map((p) => (
              <li key={p.wallet} className={`${styles.listRow} ${styles.enterOnce} justify-between`}>
                <Link
                  href={`/profile/${p.wallet}`}
                  className="flex min-w-0 flex-1 items-center gap-3 py-0.5"
                >
                  <AvatarMonogram wallet={p.wallet} name={p.display_name} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink transition-colors hover:text-accent-deep">
                        {p.display_name || short(p.wallet)}
                      </span>
                      {p.follows_me && (
                        <span className="inline-flex items-center rounded-full border border-accent/25 bg-raised px-2 py-0.5 text-[11px] font-semibold text-accent-deep">
                          Follows you
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-dim">
                      {p.bio || short(p.wallet)}
                    </span>
                  </span>
                </Link>
                <Button
                  tone={p.following ? "plain" : "primary"}
                  className="min-h-[44px] shrink-0 px-4"
                  onClick={async () => {
                    await act(p.following ? "unfollow" : "follow", p.wallet);
                    await load();
                  }}
                >
                  {p.following ? "Unfollow" : "Follow"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {people && !people.length && (
        <div className="p-5">
          {key && key !== me ? (
            <Empty hint="Private profiles are not listed in search, but you can still request sign-to-view directly.">
              <Link
                className="inline-flex min-h-[44px] items-center font-semibold text-accent-deep underline underline-offset-2"
                href={`/profile/${key}`}
              >
                Open profile {short(key)}
              </Link>
            </Empty>
          ) : (
            <Empty hint="Try another name, or paste a full Solana wallet address to open their profile.">
              No one found. Private profiles are not listed.
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}
