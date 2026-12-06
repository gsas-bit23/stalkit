"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-state";
import { ModeBadge } from "@/components/honesty/ModeBadge";
import { PositionTable } from "@/components/positions";
import { PrivatePositions } from "@/components/privacy/private-positions";
import { AvatarMonogram } from "@/components/social/AvatarMonogram";
import { CompactPositionsSummary } from "@/components/social/CompactPositionsSummary";
import { tradeVenueMode } from "@/components/social/helpers";
import styles from "@/components/social/social.module.css";
import { ago, amount, Button, Card, ConnectButton, Empty, Logo, money, Net, short, Wallet } from "@/components/ui";
import { explorerTx, mainnetAddress, mainnetTx } from "@/lib/config";
import { erExplorerTx } from "@/lib/er";
import type { Position } from "@/lib/perp";
import type { Activity } from "@/lib/server/events";
import type { Mainnet } from "@/lib/server/mainnet";

type View = {
  allowed: boolean;
  self: boolean;
  viewerFollows: boolean;
  visibility: string;
  display_name?: string | null;
  bio?: string | null;
  portfolio?: { positions: Position[]; collateral: number } | null;
  activity?: Activity[] | null;
  mainnet?: Mainnet;
};

const REASON: Record<string, string> = {
  followers: "Only this wallet's followers can see it. Follow them, then view again.",
  following: "Only people this wallet follows can see it.",
  private: "This profile is private.",
};

export default function ProfilePage() {
  const { wallet } = useParams<{ wallet: string }>();
  const { me, act, prices } = useApp();
  const [v, setV] = useState<View | null>(null);
  useEffect(() => setV(null), [me, wallet]);
  const view = async () => setV(await act<View>("view_profile", wallet));
  const follow = async () => {
    if (await act(v?.viewerFollows ? "unfollow" : "follow", wallet)) {
      setV((x) => x && { ...x, viewerFollows: !x.viewerFollows });
    }
  };

  if (!v) {
    return (
      <Card className="animate-fade-up mx-auto mt-8 max-w-md text-center">
        <div className="mx-auto mb-4 flex size-24 items-center justify-center rounded-3xl bg-raised/80 p-3">
          <img
            src="/art/studio-asset-480.webp"
            alt=""
            decoding="async"
            className="h-full w-auto object-contain drop-shadow-[0_10px_14px_rgba(45,31,112,0.16)]"
          />
        </div>
        <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1 text-xs font-semibold text-accent-deep">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
          Sign to view
        </span>
        <h1 className="font-mono text-xl font-bold text-ink">{short(wallet)}</h1>
        <p className="mt-3 mb-6 text-sm leading-relaxed text-dim">
          Sign to view this profile. {short(wallet)} will be notified that your wallet looked.
        </p>
        {me ? (
          <Button tone="primary" className="w-full sm:w-auto sm:px-7" onClick={view}>
            Sign to view
          </Button>
        ) : (
          <ConnectButton className="w-full sm:w-auto sm:px-7" />
        )}
        <p className="mt-4 text-xs text-dim">Free signature. No transaction.</p>
      </Card>
    );
  }

  return (
    <div className={`${styles.surface} mx-auto max-w-4xl space-y-6`}>
      <Card className="flex flex-wrap items-start justify-between gap-4 bg-gradient-to-r from-panel via-[#FAF8FF] to-raised/70">
        <div className="flex min-w-0 items-start gap-3.5">
          <AvatarMonogram wallet={wallet} name={v.display_name} size="lg" />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-ink sm:text-3xl">{v.display_name || short(wallet)}</h1>
            <p className="mt-1 font-mono text-xs break-all text-dim">{wallet}</p>
            <About m={v.mainnet} />
            {v.bio && <p className="mt-3 max-w-xl text-sm leading-relaxed text-ink">{v.bio}</p>}
          </div>
        </div>
        {!v.self ? (
          <div className="flex flex-wrap gap-2">
            <Button tone={v.viewerFollows ? "plain" : "primary"} onClick={follow}>
              {v.viewerFollows ? "Unfollow" : "Follow"}
            </Button>
            <Link
              href={`/messages?with=${wallet}`}
              className="studio-btn studio-btn-plain inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold"
            >
              Message
            </Link>
          </div>
        ) : (
          <Link
            href="/profile"
            className="studio-btn studio-btn-plain inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold text-accent-deep"
          >
            Edit profile &amp; privacy
          </Link>
        )}
      </Card>

      {!v.allowed ? (
        <Card className="py-10 text-center">
          <div className="mx-auto mb-4 flex size-24 items-center justify-center rounded-3xl bg-raised/80 p-3">
            <img
              src="/art/studio-asset-480.webp"
              alt=""
              decoding="async"
              className="h-full w-auto object-contain"
            />
          </div>
          <p className="mb-5 text-sm text-dim">{REASON[v.visibility]}</p>
          <Button onClick={view}>View again</Button>
        </Card>
      ) : (
        <>
          {v.mainnet && <Portfolio m={v.mainnet} />}
          <PrivatePositions wallet={wallet} />
          <Card
            title="Open positions"
            aside={
              <span className="flex flex-wrap items-center gap-2.5 text-sm text-dim">
                {v.portfolio && <span className="font-mono text-ink">{money(v.portfolio.collateral)} mUSDC free</span>}
                <Net on="devnet" />
              </span>
            }
          >
            {!v.portfolio ? (
              <Empty>Positions could not be loaded from devnet. View again in a moment.</Empty>
            ) : (
              <div className="space-y-4">
                <CompactPositionsSummary
                  positions={v.portfolio.positions}
                  prices={prices}
                  collateral={v.portfolio.collateral}
                  showTradeLink={v.self}
                />
                {v.portfolio.positions.length ? (
                  <PositionTable positions={v.portfolio.positions} />
                ) : (
                  <Empty>No open positions.</Empty>
                )}
              </div>
            )}
          </Card>
          <div className="grid items-start gap-5 md:grid-cols-2">
            <Feed
              title="Stalkit trades"
              on="devnet"
              showVenueBadge
              items={v.activity?.map((a) => ({ ...a, id: a.key }))}
              link={(sig, er) => (er ? erExplorerTx(sig) : explorerTx(sig))}
              none="Nothing in the last two weeks."
            />
            <Feed
              title="Wallet history"
              on="mainnet"
              items={v.mainnet?.history?.map((a) => ({ ...a, id: a.sig }))}
              link={mainnetTx}
              none="Nothing recent. Spam and dust are hidden."
            />
          </div>
        </>
      )}
    </div>
  );
}

/** Known name and age of the wallet on mainnet. */
function About({ m }: { m?: Mainnet }) {
  const facts = [
    m?.label && [m.label.name, m.label.category].filter(Boolean).join(", "),
    m?.since && `On mainnet since ${new Date(m.since * 1000).toLocaleDateString("en-US", { month: "long", year: "numeric" })}`,
  ].filter(Boolean);
  return facts.length ? <p className="mt-2 text-sm text-dim">{facts.join(" · ")}</p> : null;
}

function Portfolio({ m }: { m: Mainnet }) {
  const b = m.balances;
  return (
    <Card title="Portfolio" aside={<Net on="mainnet" />}>
      {!b ? (
        <Empty>The portfolio could not be loaded. View again in a moment.</Empty>
      ) : (
        <>
          <p className="font-mono text-3xl font-semibold text-ink">${money(b.usd)}</p>
          <p className="mt-1 text-xs text-dim">Estimate. Tokens without a known price are left out.</p>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {b.tokens.map((t) => (
              <li key={t.mint}>
                <a
                  className="flex items-center gap-3 rounded-2xl border border-line/70 bg-bg/60 px-3.5 py-2.5 text-sm transition-colors hover:border-accent/35 hover:bg-raised/60"
                  href={mainnetAddress(t.mint)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Logo src={t.logo} className="size-8 rounded-full" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{t.symbol || short(t.mint)}</span>
                    <span className="block font-mono text-xs text-dim">{amount(t.amount)}</span>
                  </span>
                  <span className="font-mono font-semibold text-ink">${money(t.usd)}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {!!m.nfts?.length && (
        <ul className="mt-5 grid grid-cols-4 gap-3 border-t border-line pt-5 sm:grid-cols-8">
          {m.nfts.map((n) => (
            <li key={n.id}>
              <a
                title={n.name}
                className="block text-xs text-dim hover:text-accent-deep"
                href={mainnetAddress(n.id)}
                target="_blank"
                rel="noreferrer"
              >
                <Logo src={n.image} className="block aspect-square w-full rounded-2xl" />
                <span className="mt-1.5 block truncate">{n.name}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type Item = { id: string; sig: string; time: number; text: string; wallet?: string; er?: boolean; private?: boolean };

const Feed = ({
  title,
  on,
  items,
  link,
  none,
  showVenueBadge = false,
}: {
  title: string;
  on: "mainnet" | "devnet";
  items?: Item[];
  link: (sig: string, er?: boolean) => string;
  none: string;
  showVenueBadge?: boolean;
}) => (
  <Card title={title} aside={<Net on={on} />}>
    {!items ? (
      <Empty>This could not be loaded. View again in a moment.</Empty>
    ) : !items.length ? (
      <Empty>{none}</Empty>
    ) : (
      <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line/70 bg-bg/40">
        {items.map((a) => (
          <li
            key={a.id}
            className={`${styles.enterOnce} flex items-start justify-between gap-3 px-3.5 py-3 text-sm transition-colors hover:bg-[#F7F4FF]`}
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="leading-snug text-ink break-words">
                {a.text} {a.wallet && <Wallet a={a.wallet} />}
              </p>
              {showVenueBadge && (
                <div>
                  <ModeBadge mode={tradeVenueMode(a)} />
                </div>
              )}
            </div>
            <a
              className="shrink-0 whitespace-nowrap font-mono text-xs text-dim underline decoration-line underline-offset-2 transition-colors hover:text-accent-deep hover:decoration-accent"
              href={link(a.sig, a.er)}
              target="_blank"
              rel="noreferrer"
            >
              {ago(new Date(a.time * 1000).toISOString())}
            </a>
          </li>
        ))}
      </ul>
    )}
  </Card>
);
