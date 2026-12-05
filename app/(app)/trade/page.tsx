"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { BN } from "@coral-xyz/anchor";
import { useApp } from "@/components/app-state";
import { Positions, Incoming } from "@/components/positions";
import { SessionKeyCard } from "@/components/session-key";
import { amount, Button, Card, ConnectButton, Countdown, Field, Logo, money, price$, Row, useNow } from "@/components/ui";
import { liquidationPrice, LIVE_MARKETS, positionPda, px, qty, usd, type Position, type PythPrice } from "@/lib/perp";

const Chart = dynamic(() => import("@/components/chart").then((m) => m.Chart), { ssr: false, loading: () => <div className="h-[448px] rounded-2xl bg-bg/60" /> });
const age = (p: PythPrice, now: number) => Math.max(0, Math.round(now - p.publishedAt));
const since = (s: number) => (s < 120 ? `${s}s` : `${Math.floor(s / 60)} min`);

export default function Trade() {
  const { market, prices, positions, me, incoming } = useApp();
  const now = useNow(), price = prices[market.address], change = useDayChange(market.chart);
  const mine = useMemo(() => positions.filter((p) => p.market === market.address), [positions, market]);
  const prevPriceRef = useRef<number | null>(null);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    const cur = price?.price ?? null;
    if (cur !== null && prevPriceRef.current !== null && cur !== prevPriceRef.current) {
      setFlash(cur > prevPriceRef.current ? "up" : "down");
      const t = setTimeout(() => setFlash(null), 750);
      prevPriceRef.current = cur;
      return () => clearTimeout(t);
    }
    prevPriceRef.current = cur;
  }, [price?.price, market.address]);

  useEffect(() => {
    prevPriceRef.current = null;
    setFlash(null);
  }, [market.address]);

  return (
    <div className="space-y-5">
      <div className="studio-card flex flex-col items-start justify-between gap-4 overflow-hidden bg-gradient-to-r from-panel via-[#FAF8FF] to-raised/90 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
              <span className="size-1.5 rounded-full bg-up" />
              Perpetuals studio
            </span>
            <span className="text-xs text-dim">Devnet test money · Mainnet Pyth prices</span>
          </div>
          <p className="text-sm text-dim">
            Trade {LIVE_MARKETS.length} live markets with isolated margin, 1-click session keys, and backup-wallet rescue.
          </p>
        </div>
        <div className="hidden h-20 w-44 shrink-0 overflow-hidden rounded-2xl bg-raised/50 sm:block">
          <img
            src="/art/studio-desk-800.webp"
            alt=""
            className="h-full w-full scale-110 object-cover object-right mix-blend-multiply"
          />
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[1fr_356px]">
        <div className="min-w-0 space-y-5">
          <Card>
            <Pairs />
            <div className="my-5 flex flex-wrap items-baseline gap-x-5 gap-y-2">
              <h1 className="text-xl font-bold text-ink sm:text-2xl">{market.name} perpetual</h1>
              <span
                className={`rounded-xl px-2 py-0.5 font-mono text-3xl font-semibold text-ink transition-colors ${
                  flash === "up" ? "animate-flash-up" : flash === "down" ? "animate-flash-down" : ""
                }`}
              >
                {price ? price$(price.price) : "—"}
              </span>
              {change !== null && (
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-sm font-semibold ${
                    change >= 0 ? "bg-[#EBFBF4] text-up" : "bg-[#FEF0F3] text-down"
                  }`}
                >
                  {change >= 0 ? "+" : "−"}{Math.abs(change).toFixed(2)}% today
                </span>
              )}
              {price && (
                <span className="text-sm text-dim" suppressHydrationWarning>
                  Mainnet Pyth, ±{price$(price.conf)}, updated {since(age(price, now))} ago
                </span>
              )}
            </div>
            <Chart market={market} positions={mine} />
          </Card>
          {incoming.length > 0 && <Incoming />}
          <Positions />
        </div>
        <div className="space-y-5">
          <Ticket key={market.address} />
          {me && <FastModeCard />}
          {me && <SessionKeyCard />}
          {me && <Account />}
        </div>
      </div>
    </div>
  );
}

function Pairs() {
  const { market, setMarket, prices } = useApp();
  const [tokens, setTokens] = useState<Record<string, { name: string; logo: string | null }>>({});
  useEffect(() => { fetch("/api/tokens").then((r) => (r.ok ? r.json() : {})).then(setTokens).catch(() => {}); }, []);
  return (
    <div role="tablist" aria-label="Trading pair" className="flex flex-wrap gap-2">
      {LIVE_MARKETS.map((m) => {
        const p = prices[m.address], on = m === market;
        return (
          <button
            key={m.address}
            role="tab"
            aria-selected={on}
            onClick={() => setMarket(m)}
            title={tokens[m.symbol]?.name}
            className={`studio-btn flex min-h-[44px] items-center gap-2.5 rounded-2xl border px-3 py-1.5 text-left text-sm ${
              on
                ? "border-accent bg-raised shadow-[0_6px_14px_-6px_rgba(124,92,255,0.28)]"
                : "border-line bg-bg/60 hover:border-accent/40 hover:bg-raised/60"
            }`}
          >
            <Logo key={tokens[m.symbol]?.logo} src={tokens[m.symbol]?.logo} className="size-6 rounded-full" />
            <span>
              <span className="block font-semibold text-ink">{m.symbol}</span>
              <span className="block font-mono text-xs text-dim">{p ? price$(p.price) : "—"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 24 hour change, from the same public Coinbase data as the chart. */
function useDayChange(product: string | null) {
  const [change, set] = useState<number | null>(null);
  useEffect(() => {
    set(null);
    if (!product) return;
    let live = true;
    fetch(`https://api.exchange.coinbase.com/products/${product}/stats`).then((r) => r.json())
      .then((s) => { const c = (Number(s.last) / Number(s.open) - 1) * 100; if (live && Number.isFinite(c)) set(c); }).catch(() => {});
    return () => { live = false; };
  }, [product]);
  return change;
}

function Ticket() {
  const {
    me, publicKey, market, prices, trader, maxPriceAge,
    agentSession, agentKey, agentReady,
    fastMode, erDelegated, erFreeSlots,
    ix, send, sendAsAgent, sendEr, sendErAsAgent,
  } = useApp();
  const [long, setLong] = useState(true);
  const [margin, setMargin] = useState("100");
  const [lev, setLev] = useState(Math.min(5, market.maxLeverage));
  const now = useNow(), price = prices[market.address], old = price ? age(price, now) : 0, stale = old > 180;
  const m = Number(margin) || 0, p = price?.price ?? 0, notional = m * lev, fee = (notional * market.feeBps) / 10_000;
  const size = p ? notional / p : 0, free = trader?.collateral ?? 0, cost = m + fee;
  const sessionLive = !!(agentSession && agentKey && agentReady && agentSession.expiresAt > now);
  const overSessionCap = sessionLive && agentSession!.maxMargin > 0 && m > agentSession!.maxMargin;
  const useSession = sessionLive && !overSessionCap;
  const useEr = fastMode && erDelegated && erFreeSlots.length > 0;
  const erBlockedForL1 = !fastMode && erDelegated;
  // Entry pays the confidence spread, so size a hair under the cap instead of failing at full leverage.
  const submit = () => {
    const id = useEr ? new BN(erFreeSlots[0]) : new BN(Date.now());
    const adjSize = size * 0.995;
    const optimistic: Position = {
      address: positionPda(publicKey!, id).toBase58(), market: market.address, owner: publicKey!.toBase58(),
      pendingOwner: null, transferReadyAt: 0, long, size: adjSize, entry: p, margin: m, openedAt: Math.floor(Date.now() / 1000),
    };
    const order = { id, long, size: qty(adjSize), margin: usd(m), limit: px(p * (long ? 1.01 : 0.99)) };
    if (useEr) {
      if (useSession) {
        return sendErAsAgent(`Open ${long ? "long" : "short"}`, [ix.erOpen(agentKey!.publicKey, publicKey!, market, order, true)], [market.address], { optimistic });
      }
      return sendEr(`Open ${long ? "long" : "short"}`, [ix.erOpen(publicKey!, publicKey!, market, order, false)], [market.address], { optimistic });
    }
    if (useSession) {
      return sendAsAgent(`Open ${long ? "long" : "short"}`, [ix.agentOpen(agentKey!.publicKey, publicKey!, market, order)], [market.address], { optimistic });
    }
    return send(`Open ${long ? "long" : "short"}`, [ix.open(publicKey!, market, order)], [market.address], { optimistic });
  };
  return (
    <Card>
      <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-full border border-line bg-bg p-1" role="tablist">
        {[true, false].map((l) => (
          <button
            key={String(l)}
            role="tab"
            aria-selected={long === l}
            onClick={() => setLong(l)}
            className={`min-h-[44px] rounded-full text-sm font-semibold transition-all ${
              long === l
                ? l
                  ? "studio-btn-up text-white"
                  : "studio-btn-down text-white"
                : "text-dim hover:text-ink"
            }`}
          >
            {l ? "Long" : "Short"}
          </button>
        ))}
      </div>
      <Field label="Margin" unit="mUSDC" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} />
      <label className="mt-4 block text-sm font-medium text-dim">
        <span className="flex items-center justify-between">
          Leverage
          <b className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-sm font-semibold text-accent-deep">{lev}x</b>
        </span>
        <input
          type="range"
          min={1}
          max={market.maxLeverage}
          value={lev}
          onChange={(e) => setLev(Number(e.target.value))}
          className="studio-range mt-3 w-full"
        />
      </label>
      <div className="my-4 rounded-2xl border border-line/70 bg-bg/70 px-3.5 py-2.5">
        <Row k="Execution">
          <span className={`font-sans text-xs font-semibold ${useEr ? "text-up" : "text-dim"}`}>
            {useEr ? `MagicBlock · Fast${useSession ? " + 1-click" : ""}` : `Solana · Standard${useSession ? " + 1-click" : ""}`}
          </span>
        </Row>
        <Row k="Mainnet Pyth price"><span suppressHydrationWarning>{price ? price$(p) : "—"}</span></Row>
        <Row k="Price age">
          <span suppressHydrationWarning className={price ? (old <= 15 ? "text-up" : old <= maxPriceAge - 10 ? "text-ink" : "text-down") : "text-dim"}>
            {price ? `${old}s` : "—"}
          </span>
        </Row>
        <Row k="Position size">{amount(size)} {market.symbol}</Row>
        <Row k="Liquidation price">{size ? price$(liquidationPrice({ market: market.address, long, entry: p, size, margin: m })) : "—"}</Row>
        <Row k="Fee">{money(fee)} mUSDC</Row>
      </div>
      {!me ? <ConnectButton className="w-full" /> : (
        <Button tone={long ? "up" : "down"} className="w-full py-3" disabled={m < 1 || cost > free || !p || stale || erBlockedForL1 || (fastMode && erDelegated && erFreeSlots.length === 0)} onClick={submit}>
          {stale ? "Waiting for a Pyth price"
            : erBlockedForL1 ? "Settle Fast Mode to trade on Solana"
            : (fastMode && erDelegated && erFreeSlots.length === 0) ? "All 6 ER slots open (close one)"
            : cost > free ? "Not enough collateral"
            : `Open ${long ? "long" : "short"}${useEr ? " (ER)" : ""}${useSession ? " · 1-click" : ""}`}
        </Button>
      )}
      {overSessionCap && <p className="mt-2.5 text-xs text-dim">Over session limit ({money(agentSession!.maxMargin)} mUSDC): this order will ask your main wallet to sign.</p>}
      {market.community && <p className="mt-3 text-xs text-dim">{market.symbol} uses a community-maintained Pyth price account. The prices are Pyth's own and are checked before every trade.</p>}
      {price && old > maxPriceAge - 10 && <p className="mt-3 text-xs text-dim">Pyth refreshes this price about once a minute. Your order will wait for the next update.</p>}
    </Card>
  );
}

function FastModeCard() {
  const { fastMode, setFastMode, erDelegated, erFreeSlots, lastLatencyMs, startErSession, commitErSession } = useApp();
  return (
    <Card
      title="Fast mode (MagicBlock ER)"
      aside={
        erDelegated && fastMode ? <span className="rounded-full border border-up/25 bg-[#EBFBF4] px-2.5 py-0.5 text-xs font-semibold text-up">ER active</span>
          : erDelegated ? <span className="rounded-full border border-warn/30 bg-[#FFF4E2] px-2.5 py-0.5 text-xs font-semibold text-[#8F5A0E]">Delegated</span>
          : <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">Solana · Standard</span>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-1 rounded-full border border-line bg-bg p-1" role="tablist" aria-label="Execution mode">
          <button
            type="button"
            role="tab"
            aria-selected={fastMode}
            onClick={() => setFastMode(true)}
            className={`min-h-[40px] rounded-full text-xs font-semibold transition-all ${fastMode ? "studio-pill-active text-up" : "text-dim hover:text-ink"}`}
          >
            Fast mode (ER)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!fastMode}
            onClick={() => setFastMode(false)}
            className={`min-h-[40px] rounded-full text-xs font-semibold transition-all ${!fastMode ? "studio-pill-active text-ink" : "text-dim hover:text-ink"}`}
          >
            Use standard Solana
          </button>
        </div>
        <p className="text-xs leading-relaxed text-dim">
          {erDelegated
            ? "Your trader account & 6 position slots are delegated to MagicBlock Asia ER (~10 ms blocks, 0 base fee). Shared markets stay on Solana; backup rescue works anytime."
            : "Enable Fast Mode to delegate only your personal trader state & 6 reusable position slots to MagicBlock ER. Shared markets stay on Solana."}
        </p>
        {lastLatencyMs !== null && <Row k="Last confirm"><span className="font-mono text-sm">{lastLatencyMs} ms</span></Row>}
        {erDelegated ? (
          <>
            <Row k="Free ER slots">{erFreeSlots.length} / 6</Row>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button tone="ghost" onClick={() => commitErSession(false)}>Commit to Solana</Button>
              <Button tone="plain" onClick={() => commitErSession(true)}>Exit &amp; settle</Button>
            </div>
          </>
        ) : fastMode ? (
          <Button tone="primary" className="w-full" onClick={startErSession}>Start Fast Mode session</Button>
        ) : null}
      </div>
    </Card>
  );
}

function Account() {
  const { publicKey, trader, balance, erDelegated, commitErSession, ix, send } = useApp();
  const [value, setValue] = useState("");
  const now = useNow(), me = publicKey!, n = Number(value) || 0;
  const wait = trader ? trader.lastFaucet + 600 : 0, pending = trader?.withdrawReadyAt ?? 0;
  const setup = trader ? [] : [ix.initTrader(me, me)];
  const onL1 = async (label: string, ixs: Parameters<typeof send>[1]) => {
    if (erDelegated) {
      const settled = await commitErSession(true);
      if (!settled) return false;
    }
    return send(label, ixs);
  };
  return (
    <Card title="Account">
      <Row k="Free collateral">{money(trader?.collateral ?? 0)} mUSDC</Row>
      <Row k="In wallet">{money(balance)} mUSDC</Row>
      <Button tone="primary" className="mt-3 w-full" disabled={wait > now} onClick={() => onL1("Get test money", [...setup, ix.createTokenAccount(me), ix.faucet(me), ix.deposit(me, usd(1000))])}>
        {wait > now ? <>More test money in <Countdown until={wait} /></> : "Get 1,000 test mUSDC"}
      </Button>
      <details className="mt-4 text-sm">
        <summary className="min-h-[44px] flex items-center font-medium text-dim hover:text-ink">Deposit or withdraw</summary>
        <div className="mt-2 space-y-3">
          {erDelegated && <p className="text-xs text-dim">Deposits &amp; withdrawals run on Solana and will settle your Fast Mode session first.</p>}
          <Field label="Amount" unit="mUSDC" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!n || n > balance} onClick={() => onL1("Deposit", [...setup, ix.deposit(me, usd(n))])}>Deposit</Button>
            {trader?.backup
              ? <Button disabled={!n || n > trader.collateral} onClick={() => onL1("Request withdrawal", [ix.requestWithdraw(me, usd(n))])}>Request withdrawal</Button>
              : <Button disabled={!n || n > (trader?.collateral ?? 0)} onClick={() => onL1("Withdraw", [ix.createTokenAccount(me), ix.withdraw(me, usd(n))])}>Withdraw</Button>}
          </div>
          {trader?.backup && <p className="text-xs text-dim">You have a backup wallet, so withdrawals wait out a timelock. Your backup can cancel them.</p>}
        </div>
      </details>
      {pending > 0 && (
        <div className="mt-4 rounded-2xl border border-line bg-bg/80 p-3.5 text-sm">
          <Row k={`Withdrawing ${money(trader!.withdrawAmount)}`}><Countdown until={pending} /></Row>
          <div className="mt-2.5 flex gap-2">
            <Button disabled={pending > now} onClick={() => onL1("Withdraw", [ix.createTokenAccount(me), ix.withdraw(me, usd(trader!.withdrawAmount))])}>Complete</Button>
            <Button tone="ghost" onClick={() => onL1("Cancel withdrawal", [ix.cancelWithdraw(me, me)])}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
