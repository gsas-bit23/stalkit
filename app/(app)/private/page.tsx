"use client";
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { useApp } from "@/components/app-state";
import { Button, Card, Field, Gate, money, Row } from "@/components/ui";
import { WhatIsHidden } from "@/components/privacy/what-is-hidden";
import { openShielded, UNLOCK_MESSAGE, type Shielded } from "@/lib/shielded";
import { usd } from "@/lib/perp";

export default function Private() {
  const { me } = useApp();
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
          <span className="size-1.5 rounded-full bg-accent" />
          Devnet beta
        </span>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">Private balance</h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-dim">
          Send test money to another trader without showing how much. Powered by Helius Privacy Rings, a devnet beta.
        </p>
      </div>
      <Gate why="Connect a wallet to use a private balance."><Content key={me} /></Gate>
      <Card title="What is hidden, and what is not">
        <ul className="space-y-2.5 text-sm text-dim [&_b]:font-semibold [&_b]:text-ink">
          <li className="rounded-2xl border border-line/70 bg-bg/70 px-4 py-3">
            <b>Hidden:</b> the amount of a private send. Once you have sent or received one, your private balance is hidden too.
          </li>
          <li className="rounded-2xl border border-line/70 bg-bg/70 px-4 py-3">
            <b>Public:</b> which wallets are involved, and every amount you add or withdraw. This does not unlink your wallets.
          </li>
          <li className="rounded-2xl border border-line/70 bg-bg/70 px-4 py-3">
            <b>Also public:</b> your trading account and backup wallet. Your positions are public too, unless you trade in MagicBlock · Private mode (below).
          </li>
          <li className="rounded-2xl border border-line/70 bg-bg/70 px-4 py-3">
            Your backup wallet cannot rescue a private balance.
          </li>
        </ul>
      </Card>
      <WhatIsHidden />
    </div>
  );
}

const errorText = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  return /insufficient|balance/i.test(text) ? "Not enough private balance" : text.split("\n")[0].slice(0, 160);
};

function Content() {
  const { publicKey, trader, balance, ix, send, refresh, setToast } = useApp();
  const { signMessage } = useWallet();
  const [ring, setRing] = useState<Shielded | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [add, setAdd] = useState("50"), [out, setOut] = useState("25"), [pay, setPay] = useState("25"), [to, setTo] = useState("");
  const me = publicKey!;

  const unlock = async () => {
    try {
      const base = `${location.origin}/api`;
      const r = await openShielded(await signMessage!(new TextEncoder().encode(UNLOCK_MESSAGE)), { solanaRpcUrl: `${base}/rpc`, indexerUrl: `${base}/spr`, proverUrl: `${base}/spr` });
      setHeld(await r.sync());
      setRing(r);
    } catch (e) { setToast({ text: errorText(e), kind: "error" }); }
  };
  useEffect(() => {
    if (!ring) return;
    const t = setInterval(() => ring.sync().then(setHeld).catch(() => {}), 10_000);
    return () => clearInterval(t);
  }, [ring]);

  if (!ring) return (
    <Card className="animate-fade-up text-center">
      <div className="mx-auto mb-4 flex size-24 items-center justify-center rounded-3xl bg-raised/80 p-3">
        <img src="/art/studio-asset-480.webp" alt="" loading="lazy" className="h-full w-auto object-contain drop-shadow-[0_10px_14px_rgba(45,31,112,0.16)]" />
      </div>
      <p className="mx-auto mb-5 max-w-md text-sm leading-relaxed text-dim">
        Sign once to unlock it. The key is made from your signature and never leaves this browser.
      </p>
      <Button tone="primary" className="px-7" onClick={unlock}>Unlock private balance</Button>
    </Card>
  );

  /** A transaction signed by the private key itself. */
  const run = async (label: string, go: () => Promise<string>) => {
    try {
      const fees = await ring.topUp(me);
      if (fees.length && !(await send("Add fee money to your private key", fees))) return false;
      setToast({ text: `${label}…`, kind: "busy" });
      const sig = await go();
      setHeld(await ring.sync());
      setToast({ text: `${label}: done`, kind: "ok", sig });
      await refresh();
      return true;
    } catch (e) { setToast({ text: errorText(e), kind: "error" }); return false; }
  };
  const deposit = async () => {
    const n = Number(add), short = Math.max(0, n - balance), before = held ?? 0;
    const ok = await send("Add to private balance", [
      ...(short ? [ix.withdraw(me, usd(short))] : []), ...(await ring.topUp(me)), await ring.deposit(me, n),
    ]);
    // The indexer needs a moment to see the deposit.
    for (let i = 0; ok && i < 15; i++) { const now = await ring.sync(); setHeld(now); if (now > before) break; await new Promise((r) => setTimeout(r, 1000)); }
  };
  const toTrading = async () => {
    const n = Number(out);
    if (await run("Withdraw to wallet", () => ring.withdraw(me, n))) await send("Add to trading account", [...(trader ? [] : [ix.initTrader(me, me)]), ix.deposit(me, usd(n))]);
  };
  // With a backup wallet, money leaving the trading account is timelocked, so only wallet money can be added.
  const available = balance + (trader && !trader.backup ? trader.collateral : 0);
  const valid = (v: string, max: number) => Number(v) > 0 && Number(v) <= max;

  return (
    <>
      <Card>
        <p className="text-sm font-medium text-dim">Private balance</p>
        <p className="mt-1 font-mono text-4xl font-semibold text-ink">{money(held ?? 0)} <span className="text-lg font-normal text-dim">mUSDC</span></p>
        <div className="mt-4 border-t border-line pt-3">
          <Row k="Your private address">
            <Button tone="ghost" className="!min-h-[36px] !px-2 text-accent-deep" onClick={() => navigator.clipboard.writeText(ring.privateAddress)} title={ring.privateAddress}>
              Copy {ring.privateAddress.slice(0, 6)}…
            </Button>
          </Row>
        </div>
      </Card>
      <div className="grid items-start gap-5 md:grid-cols-3">
        <Card title="Add">
          <Field label="Amount to add" unit="mUSDC" inputMode="decimal" value={add} onChange={(e) => setAdd(e.target.value)} />
          <p className="my-3 text-xs text-dim">{money(available)} available. The amount is public.</p>
          <Button tone="primary" className="w-full" disabled={!valid(add, available)} onClick={deposit}>Add</Button>
        </Card>
        <Card title="Send privately">
          <div className="space-y-3">
            <Field label="Private address" value={to} onChange={(e) => setTo(e.target.value.trim())} />
            <Field label="Amount to send" unit="mUSDC" inputMode="decimal" value={pay} onChange={(e) => setPay(e.target.value)} />
          </div>
          <p className="my-3 text-xs text-dim">The amount is hidden.</p>
          <Button tone="primary" className="w-full" disabled={!valid(pay, held ?? 0) || to.length < 100} onClick={() => run("Send privately", () => ring.send(to, Number(pay)))}>Send</Button>
        </Card>
        <Card title="Move to trading">
          <Field label="Amount to move" unit="mUSDC" inputMode="decimal" value={out} onChange={(e) => setOut(e.target.value)} />
          <p className="my-3 text-xs text-dim">The amount is public.</p>
          <div className="grid gap-2">
            <Button tone="primary" disabled={!valid(out, held ?? 0)} onClick={toTrading}>To trading account</Button>
            <Button disabled={!valid(out, held ?? 0)} onClick={() => run("Withdraw to wallet", () => ring.withdraw(new PublicKey(me), Number(out)))}>To wallet</Button>
          </div>
        </Card>
      </div>
    </>
  );
}
