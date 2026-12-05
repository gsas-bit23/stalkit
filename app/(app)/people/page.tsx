"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { parseKey } from "@/components/positions";
import { Button, Card, Empty, Field, Gate, short } from "@/components/ui";

type Person = { wallet: string; display_name: string | null; bio: string | null; visibility: string; following: boolean; follows_me: boolean };

export default function People() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">People</h1>
        <p className="mt-1 text-sm text-dim">Find traders, check who follows you, and open profiles with sign-to-view.</p>
      </div>
      <Gate social why="Sign in to find and follow other traders."><List /></Gate>
    </div>
  );
}

function List() {
  const { get, act, me } = useApp();
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[] | null>(null);
  const load = useCallback(async () => setPeople((await get<{ people: Person[] }>(`/api/people?q=${encodeURIComponent(q)}`))?.people ?? []), [get, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  const key = parseKey(q)?.toBase58();
  return (
    <Card>
      <Field label="Search by name or wallet address" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-4 space-y-2">
        {people?.map((p) => (
          <li
            key={p.wallet}
            className="animate-fade-up flex items-center justify-between gap-4 rounded-2xl border border-line/70 bg-bg/60 px-4 py-3.5 transition-colors hover:border-accent/35 hover:bg-raised/60"
          >
            <Link href={`/profile/${p.wallet}`} className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep ring-1 ring-line">
                {(p.display_name || p.wallet).slice(0, 2).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink hover:text-accent-deep">
                  {p.display_name || short(p.wallet)}
                </span>
                <span className="block truncate text-sm text-dim">
                  {p.bio || short(p.wallet)}{p.follows_me && ". Follows you"}
                </span>
              </span>
            </Link>
            <Button tone={p.following ? "plain" : "primary"} onClick={async () => { await act(p.following ? "unfollow" : "follow", p.wallet); await load(); }}>
              {p.following ? "Unfollow" : "Follow"}
            </Button>
          </li>
        ))}
      </ul>
      {people && !people.length && (
        key && key !== me ? (
          <div className="mt-4">
            <Empty>
              <Link className="font-semibold text-accent-deep underline underline-offset-2" href={`/profile/${key}`}>
                Open profile {short(key)}
              </Link>
            </Empty>
          </div>
        ) : (
          <div className="mt-4">
            <Empty>No one found. Private profiles are not listed.</Empty>
          </div>
        )
      )}
    </Card>
  );
}
