"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { PositionTable } from "@/components/positions";
import { ago, amount, Button, Card, ConnectButton, Empty, money, Row, short, Wallet } from "@/components/ui";
import { explorerAddress, explorerTx } from "@/lib/config";
import type { Position } from "@/lib/perp";
import type { Activity } from "@/lib/server/events";
import type { Holdings } from "@/lib/server/portfolio";

type View = {
  allowed: boolean; self: boolean; viewerFollows: boolean; visibility: string; display_name?: string | null; bio?: string | null;
  portfolio?: { positions: Position[]; collateral: number } | null;
  holdings?: Holdings | null; activity?: Activity[] | null;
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
      {!v.allowed ? <Card className="py-10 text-center"><p className="mb-5 text-dim">{REASON[v.visibility]}</p><Button onClick={view}>View again</Button></Card> : <>
        <Card title="Open positions" aside={v.portfolio && <span className="text-sm text-dim">{money(v.portfolio.collateral)} mUSDC free</span>}>
          {!v.portfolio ? <Empty>Positions could not be loaded from devnet. View again in a moment.</Empty> : v.portfolio.positions.length ? <PositionTable positions={v.portfolio.positions} /> : <Empty>No open positions.</Empty>}
        </Card>
        <div className="grid items-start gap-5 md:grid-cols-[1fr_18rem]">
          <Card title="Activity">
            {!v.activity ? <Empty>Activity could not be loaded. View again in a moment.</Empty> : !v.activity.length ? <Empty>Nothing in the last two weeks.</Empty> : (
              <ul>{v.activity.map((a) => (
                <li key={a.key} className="flex gap-3 border-t border-line py-3 text-sm first:border-0">
                  <span className="flex-1">{a.text} {a.wallet && <Wallet a={a.wallet} />}</span>
                  <a className="whitespace-nowrap text-dim hover:text-accent" href={explorerTx(a.sig)} target="_blank" rel="noreferrer">{ago(new Date(a.time * 1000).toISOString())}</a>
                </li>))}
              </ul>)}
          </Card>
          <Card title="Wallet holdings">
            {!v.holdings ? <Empty>Holdings could not be loaded. View again in a moment.</Empty> : <>
              <Row k="SOL">{amount(v.holdings.sol)}</Row>
              {v.holdings.tokens.map((t) => <Row key={t.mint} k={t.name || short(t.mint)}><a className="hover:text-accent" href={explorerAddress(t.mint)} target="_blank" rel="noreferrer">{amount(t.amount)}</a></Row>)}
            </>}
          </Card>
        </div>
      </>}
    </div>
  );
}
