"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { BN } from "@coral-xyz/anchor";
import { useApp } from "@/components/app-state";
import { Positions, Incoming } from "@/components/positions";
import { Button, Card, ConnectButton, Countdown, Field, money, Row, useNow } from "@/components/ui";
import { FEE_RATE, liquidationPrice, MAX_LEVERAGE, sol, usd } from "@/lib/perp";

const Chart = dynamic(() => import("@/components/chart").then((m) => m.Chart), { ssr: false, loading: () => <div className="h-[448px]" /> });

export default function Trade() {
  const { price, positions, me, incoming } = useApp();
  const now = useNow();
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-5">
        <Card>
          <div className="mb-5 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <h1 className="font-semibold">SOL perpetual</h1>
            <span className="text-3xl font-semibold">{price ? `$${money(price.price)}` : "—"}</span>
            {price && <span className="text-sm text-dim" suppressHydrationWarning>Pyth, ±${money(price.conf, 3)}, updated {Math.max(0, Math.round(now - price.publishedAt))}s ago</span>}
          </div>
          <Chart positions={positions} />
        </Card>
        {incoming.length > 0 && <Incoming />}
        <Positions />
      </div>
      <div className="space-y-5"><Ticket />{me && <Account />}</div>
    </div>
  );
}

function Ticket() {
  const { me, publicKey, price, trader, ix, send } = useApp();
  const [long, setLong] = useState(true);
  const [margin, setMargin] = useState("100");
  const [lev, setLev] = useState(5);
  const m = Number(margin) || 0, p = price?.price ?? 0, notional = m * lev;
  const size = p ? notional / p : 0, free = trader?.collateral ?? 0;
  const cost = m + notional * FEE_RATE;
  // Entry pays the confidence spread, so size a hair under the cap instead of failing at 10x.
  const order = { id: new BN(Date.now()), long, size: sol(size * 0.995), margin: usd(m), limit: usd(p * (long ? 1.01 : 0.99)) };
  return (
    <Card>
      <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-bg p-1" role="tablist">
        {[true, false].map((l) => <button key={String(l)} role="tab" aria-selected={long === l} onClick={() => setLong(l)} className={`rounded-md py-2 text-sm font-semibold ${long === l ? (l ? "bg-up text-bg" : "bg-down text-bg") : "text-dim"}`}>{l ? "Long" : "Short"}</button>)}
      </div>
      <Field label="Margin" unit="mUSDC" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
      <label className="mt-4 block text-sm text-dim"><span className="flex justify-between">Leverage <b className="text-ink">{lev}x</b></span>
        <input type="range" min={1} max={MAX_LEVERAGE} value={lev} onChange={(e) => setLev(Number(e.target.value))} className="mt-2 w-full accent-accent" /></label>
      <div className="my-4 border-t border-line pt-3">
        <Row k="Position size">{money(size, 3)} SOL</Row>
        <Row k="Liquidation price">{size ? `$${money(liquidationPrice({ long, entry: p, size, margin: m }))}` : "—"}</Row>
        <Row k="Fee">{money(notional * FEE_RATE)} mUSDC</Row>
      </div>
      {!me ? <ConnectButton className="w-full" /> : (
        <Button tone={long ? "up" : "down"} className="w-full !py-3" disabled={m < 1 || cost > free || !p} onClick={() => send(`Open ${long ? "long" : "short"}`, [ix.open(publicKey!, order)])}>
          {cost > free ? "Not enough collateral" : `Open ${long ? "long" : "short"}`}
        </Button>
      )}
    </Card>
  );
}

function Account() {
  const { publicKey, trader, balance, ix, send } = useApp();
  const [amount, setAmount] = useState("");
  const now = useNow(), me = publicKey!, n = Number(amount) || 0;
  const wait = trader ? trader.lastFaucet + 600 : 0, pending = trader?.withdrawReadyAt ?? 0;
  const setup = trader ? [] : [ix.initTrader(me, me)];
  return (
    <Card title="Account">
      <Row k="Free collateral">{money(trader?.collateral ?? 0)} mUSDC</Row>
      <Row k="In wallet">{money(balance)} mUSDC</Row>
      <Button tone="primary" className="mt-3 w-full" disabled={wait > now} onClick={() => send("Get test money", [...setup, ix.createTokenAccount(me), ix.faucet(me), ix.deposit(me, usd(1000))])}>
        {wait > now ? <>More test money in <Countdown until={wait} /></> : "Get 1,000 test mUSDC"}
      </Button>
      <details className="mt-4 text-sm"><summary className="text-dim hover:text-ink">Deposit or withdraw</summary>
        <div className="mt-3 space-y-3">
          <Field label="Amount" unit="mUSDC" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!n || n > balance} onClick={() => send("Deposit", [...setup, ix.deposit(me, usd(n))])}>Deposit</Button>
            {trader?.backup
              ? <Button disabled={!n || n > trader.collateral} onClick={() => send("Request withdrawal", [ix.requestWithdraw(me, usd(n))])}>Request withdrawal</Button>
              : <Button disabled={!n || n > (trader?.collateral ?? 0)} onClick={() => send("Withdraw", [ix.createTokenAccount(me), ix.withdraw(me, usd(n))])}>Withdraw</Button>}
          </div>
          {trader?.backup && <p className="text-xs text-dim">You have a backup wallet, so withdrawals wait out a timelock. Your backup can cancel them.</p>}
        </div>
      </details>
      {pending > 0 && (
        <div className="mt-4 rounded-lg border border-line p-3 text-sm">
          <Row k={`Withdrawing ${money(trader!.withdrawAmount)}`}><Countdown until={pending} /></Row>
          <div className="mt-2 flex gap-2">
            <Button disabled={pending > now} onClick={() => send("Withdraw", [ix.createTokenAccount(me), ix.withdraw(me, usd(trader!.withdrawAmount))])}>Complete</Button>
            <Button tone="ghost" onClick={() => send("Cancel withdrawal", [ix.cancelWithdraw(me, me)])}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
