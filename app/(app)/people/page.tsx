"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { parseKey } from "@/components/positions";
import { Button, Card, Empty, Field, Gate, short } from "@/components/ui";

type Person = { wallet: string; display_name: string | null; bio: string | null; visibility: string; following: boolean; follows_me: boolean };

export default function People() {
  return <div className="mx-auto max-w-3xl space-y-5"><h1 className="text-2xl font-semibold">People</h1><Gate social why="Sign in to find and follow other traders."><List /></Gate></div>;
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
      <ul className="mt-4">
        {people?.map((p) => (
          <li key={p.wallet} className="flex items-center justify-between gap-4 border-t border-line py-4">
            <Link href={`/profile/${p.wallet}`} className="min-w-0"><span className="font-medium hover:text-accent">{p.display_name || short(p.wallet)}</span>
              <span className="block truncate text-sm text-dim">{p.bio || short(p.wallet)}{p.follows_me && ". Follows you"}</span></Link>
            <Button tone={p.following ? "plain" : "primary"} onClick={async () => { await act(p.following ? "unfollow" : "follow", p.wallet); await load(); }}>{p.following ? "Unfollow" : "Follow"}</Button>
          </li>
        ))}
      </ul>
      {people && !people.length && (key && key !== me ? <Empty><Link className="text-accent" href={`/profile/${key}`}>Open profile {short(key)}</Link></Empty> : <Empty>No one found. Private profiles are not listed.</Empty>)}
    </Card>
  );
}
