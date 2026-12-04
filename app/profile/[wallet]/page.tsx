"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { PositionTable } from "@/components/positions";
import { Button, Card, ConnectButton, Empty, money, short } from "@/components/ui";
import type { Position } from "@/lib/perp";

type View = {
  allowed: boolean; self: boolean; viewerFollows: boolean; visibility: string; display_name?: string | null; bio?: string | null;
  portfolio?: { positions: Position[]; collateral: number } | null;
};
const REASON: Record<string, string> = {
  followers: "Only this wallet's followers can see it. Follow them, then view again.", following: "Only people this wallet follows can see it.", private: "This profile is private.",
};

export default function ProfilePage() {
  const { wallet } = useParams<{ wallet: string }>();
  const { me, act } = useApp();
  const [v, setV] = useState<View | null>(null);
  useEffect(() => setV(null), [me, wallet]);
  const view = async () => setV(await act<View>("view_profile", wallet));
  const follow = async () => { if (await act(v?.viewerFollows ? "unfollow" : "follow", wallet)) setV((x) => x && { ...x, viewerFollows: !x.viewerFollows }); };

  if (!v) return (
    <Card className="mx-auto mt-10 max-w-md text-center">
      <h1 className="text-xl font-semibold">{short(wallet)}</h1>
      <p className="mt-3 mb-6 text-dim">Sign to view this profile. {short(wallet)} will be notified that your wallet looked.</p>
      {me ? <Button tone="primary" className="!px-6 !py-3" onClick={view}>Sign to view</Button> : <ConnectButton />}
      <p className="mt-4 text-xs text-dim">Free signature. No transaction.</p>
    </Card>
  );
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-semibold">{v.display_name || short(wallet)}</h1><p className="mt-1 text-xs break-all text-dim">{wallet}</p>{v.bio && <p className="mt-3 max-w-xl">{v.bio}</p>}</div>
        {!v.self && <div className="flex gap-2"><Button tone={v.viewerFollows ? "plain" : "primary"} onClick={follow}>{v.viewerFollows ? "Unfollow" : "Follow"}</Button><Link href={`/messages?with=${wallet}`} className="rounded-lg border border-line bg-raised px-3.5 py-2 text-sm font-medium hover:border-dim">Message</Link></div>}
      </div>
      {!v.allowed ? <Card className="py-10 text-center"><p className="mb-5 text-dim">{REASON[v.visibility]}</p><Button onClick={view}>View again</Button></Card> : (
        <Card title="Open positions" aside={v.portfolio && <span className="text-sm text-dim">{money(v.portfolio.collateral)} mUSDC free</span>}>
          {!v.portfolio ? <Empty>Positions could not be loaded from devnet. View again in a moment.</Empty> : v.portfolio.positions.length ? <PositionTable positions={v.portfolio.positions} /> : <Empty>No open positions.</Empty>}
        </Card>
      )}
    </div>
  );
}
