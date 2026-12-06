"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { PositionTable } from "@/components/positions";
import { PrivatePositions } from "@/components/privacy/private-positions";
import { ago, amount, Button, Card, ConnectButton, Empty, Logo, money, Net, short, Wallet } from "@/components/ui";
import { explorerTx, mainnetAddress, mainnetTx } from "@/lib/config";
import type { Position } from "@/lib/perp";
import type { Activity } from "@/lib/server/events";
import type { Mainnet } from "@/lib/server/mainnet";

type View = {
  allowed: boolean; self: boolean; viewerFollows: boolean; visibility: string; display_name?: string | null; bio?: string | null;
  portfolio?: { positions: Position[]; collateral: number } | null;
  activity?: Activity[] | null; mainnet?: Mainnet;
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
        <div><h1 className="text-2xl font-semibold">{v.display_name || short(wallet)}</h1><p className="mt-1 text-xs break-all text-dim">{wallet}</p><About m={v.mainnet} />{v.bio && <p className="mt-3 max-w-xl">{v.bio}</p>}</div>
        {!v.self && <div className="flex gap-2"><Button tone={v.viewerFollows ? "plain" : "primary"} onClick={follow}>{v.viewerFollows ? "Unfollow" : "Follow"}</Button><Link href={`/messages?with=${wallet}`} className="rounded-lg border border-line bg-raised px-3.5 py-2 text-sm font-medium hover:border-dim">Message</Link></div>}
      </div>
      {!v.allowed ? <Card className="py-10 text-center"><p className="mb-5 text-dim">{REASON[v.visibility]}</p><Button onClick={view}>View again</Button></Card> : <>
        {v.mainnet && <Portfolio m={v.mainnet} />}
        <PrivatePositions wallet={wallet} />
        <Card title="Open positions" aside={<span className="flex items-center gap-3 text-sm text-dim">{v.portfolio && `${money(v.portfolio.collateral)} mUSDC free`}<Net on="devnet" /></span>}>
          {!v.portfolio ? <Empty>Positions could not be loaded from devnet. View again in a moment.</Empty> : v.portfolio.positions.length ? <PositionTable positions={v.portfolio.positions} /> : <Empty>No open positions.</Empty>}
        </Card>
        <div className="grid items-start gap-5 md:grid-cols-2">
          <Feed title="Stalkit trades" on="devnet" items={v.activity?.map((a) => ({ ...a, id: a.key }))} link={explorerTx} none="Nothing in the last two weeks." />
          <Feed title="Wallet history" on="mainnet" items={v.mainnet?.history?.map((a) => ({ ...a, id: a.sig }))} link={mainnetTx} none="Nothing recent. Spam and dust are hidden." />
        </div>
      </>}
    </div>
  );
}

/** Known name and age of the wallet on mainnet. */
function About({ m }: { m?: Mainnet }) {
  const facts = [m?.label && [m.label.name, m.label.category].filter(Boolean).join(", "), m?.since && `On mainnet since ${new Date(m.since * 1000).toLocaleDateString("en-US", { month: "long", year: "numeric" })}`].filter(Boolean);
  return facts.length ? <p className="mt-2 text-sm text-dim">{facts.join(" · ")}</p> : null;
}

function Portfolio({ m }: { m: Mainnet }) {
  const b = m.balances;
  return (
    <Card title="Portfolio" aside={<Net on="mainnet" />}>
      {!b ? <Empty>The portfolio could not be loaded. View again in a moment.</Empty> : <>
        <p className="text-3xl font-semibold">${money(b.usd)}</p>
        <p className="mt-1 text-xs text-dim">Estimate. Tokens without a known price are left out.</p>
        <ul className="mt-4 grid gap-x-8 sm:grid-cols-2">{b.tokens.map((t) => (
          <li key={t.mint}><a className="flex items-center gap-3 py-2 text-sm hover:text-accent" href={mainnetAddress(t.mint)} target="_blank" rel="noreferrer">
            <Logo src={t.logo} className="size-7 rounded-full" /><span className="flex-1">{t.symbol || short(t.mint)}<span className="block text-xs text-dim">{amount(t.amount)}</span></span>${money(t.usd)}
          </a></li>))}
        </ul>
      </>}
      {!!m.nfts?.length && <ul className="mt-5 grid grid-cols-4 gap-3 border-t border-line pt-5 sm:grid-cols-8">{m.nfts.map((n) => (
        <li key={n.id}><a title={n.name} className="block text-xs text-dim hover:text-accent" href={mainnetAddress(n.id)} target="_blank" rel="noreferrer">
          <Logo src={n.image} className="block aspect-square w-full rounded-lg" /><span className="mt-1.5 block truncate">{n.name}</span>
        </a></li>))}
      </ul>}
    </Card>
  );
}

type Item = { id: string; sig: string; time: number; text: string; wallet?: string };
const Feed = ({ title, on, items, link, none }: { title: string; on: "mainnet" | "devnet"; items?: Item[]; link: (sig: string) => string; none: string }) => (
  <Card title={title} aside={<Net on={on} />}>
    {!items ? <Empty>This could not be loaded. View again in a moment.</Empty> : !items.length ? <Empty>{none}</Empty> : (
      <ul>{items.map((a) => (
        <li key={a.id} className="flex gap-3 border-t border-line py-3 text-sm first:border-0">
          <span className="min-w-0 flex-1">{a.text} {a.wallet && <Wallet a={a.wallet} />}</span>
          <a className="whitespace-nowrap text-dim hover:text-accent" href={link(a.sig)} target="_blank" rel="noreferrer">{ago(new Date(a.time * 1000).toISOString())}</a>
        </li>))}
      </ul>)}
  </Card>
);
