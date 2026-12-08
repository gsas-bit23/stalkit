"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import BN from "bn.js";
import { LAMPORTS_PER_SOL, type PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import { useApp } from "@/components/app-state";
import { Positions, Incoming } from "@/components/positions";
import { SessionKeyCard } from "@/components/session-key";
import { ExecutionCard, ModeSelector, useExecutionChoice } from "@/components/privacy/execution-card";
import { amount, Button, Card, ConnectButton, Countdown, Field, money, price$, Row, useNow } from "@/components/ui";
import { MarketsTable, useMarketRows } from "@/components/markets";
import { ErFeedsProvider, useErFeeds, useErPriceOk } from "@/components/trade/er-feeds";
import { useAppNavHeight } from "@/components/shell";
import { DocLink, Hint } from "@/components/hint";
import { EXECUTION_LABEL } from "@/lib/private-er";
import { BORROW_PER_HOUR, liquidationPrice, LIVE_MARKETS, MARKETS, positionPda, px, qty, usd, type Position, type PythPrice } from "@/lib/perp";
import { parseMarketParam, parseModeParam, rowStatusForMode, syncTradeUrl } from "@/lib/trade-modes";
import { withProbeSignal } from "@/lib/probe-abort";
import { LAZER_MAX_AGE, maxAgeOf } from "@/lib/price-feeds";

const Chart = dynamic(() => import("@/components/chart").then((m) => m.Chart), { ssr: false, loading: () => <div className="h-[448px] rounded-2xl bg-bg/60" /> });
const age = (p: PythPrice, now: number) => Math.max(0, Math.round(now - p.publishedAt));
/** 44px tall touch target with the same 8px track drawn in the middle (overrides the global studio-range box). */
const RANGE_HIT_AREA = {
  height: 44,
  border: 0,
  background: "linear-gradient(var(--color-raised), var(--color-raised)) center / calc(100% - 2px) 6px no-repeat, linear-gradient(var(--color-line), var(--color-line)) center / 100% 8px no-repeat",
} as const;
const since = (s: number) => (s < 120 ? `${s}s` : `${Math.floor(s / 60)} min`);

export default function TradePage() {
  return (
    <ErFeedsProvider markets={LIVE_MARKETS}>
      <Trade />
    </ErFeedsProvider>
  );
}

/** Applies `?market=SOL&mode=private` on arrival. The URL is only rewritten by user actions (table select,
 *  mode pick), so a provider remount re-applies the same deep link instead of overwriting it. */
function useTradeParams() {
  const { setMarket } = useApp();
  const { pick } = useExecutionChoice();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const m = parseMarketParam(q.get("market"), MARKETS);
    if (m) setMarket(m);
    const mode = parseModeParam(q.get("mode"));
    if (mode) pickRef.current(mode, { url: false });
  }, [setMarket]);
}

function Trade() {
  const { market, prices, positions, me, incoming } = useApp();
  useTradeParams();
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
      <MarketsPicker />
      {/* Phones: price and chart, the ticket, positions, then the session and account cards. Wide screens: two
          columns. The column wrappers are display:contents on phones so their cards can be ordered as one list. */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[1fr_356px] lg:items-start">
        <div className="contents lg:block lg:min-w-0 lg:space-y-5">
          <div className="order-1 min-w-0">
          <div id="market-price" style={{ scrollMarginTop: "calc(var(--app-nav-h, 64px) + 12px)" }}>
          <Card>
            <div className="mb-5 flex flex-wrap items-baseline gap-x-5 gap-y-2">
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
                  Pyth ±{price$(price.conf)} · {since(age(price, now))} ago
                </span>
              )}
            </div>
            <Chart market={market} positions={mine} />
          </Card>
          </div>
          </div>
          <div className="order-3 min-w-0 space-y-5">
            {incoming.length > 0 && <Incoming />}
            <Positions />
          </div>
        </div>
        <div className="contents lg:block lg:space-y-5">
          <div id="ticket" className="order-2" style={{ scrollMarginTop: "calc(var(--app-nav-h, 64px) + 12px)" }}>
            <Ticket key={market.address} />
          </div>
          {me && (
            <div className="order-4 space-y-5">
              <ExecutionCard />
              <SessionKeyCard />
              <Account />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The markets table is the market picker. Prices come from app state (the same feed the ticket checks for
 *  staleness) and Fast/Private gating from the one rollup-price map the ticket's submit guard uses. */
function MarketsPicker() {
  const { market, setMarket, prices } = useApp();
  const { choice } = useExecutionChoice();
  const feeds = useErFeeds();
  const navH = useAppNavHeight();
  const { rows: base, loading, lastUpdatedAt } = useMarketRows({ prices });
  const rows = useMemo(() => base.map((r) => {
    const m = MARKETS.find((x) => x.symbol === r.symbol)!;
    return { ...r, ...rowStatusForMode(r, choice, m, feeds[m.address]) };
  }), [base, choice, feeds]);
  const standardOnly = choice !== "standard" ? rows.filter((r) => r.status === "standard-only").length : 0;
  const rollupOnly = choice === "standard" ? rows.filter((r) => r.status === "rollup-only").length : 0;
  const select = (symbol: string) => {
    const m = LIVE_MARKETS.find((x) => x.symbol === symbol);
    if (m) { setMarket(m); syncTradeUrl({ market: m.symbol }); }
    return m;
  };
  // Picking a row brings the chosen market's price + chart into view when it is off screen (always on 390 px,
  // where the price card sits below the table).
  const pickRow = (symbol: string) => {
    if (!select(symbol)) return;
    requestAnimationFrame(() => {
      const card = document.getElementById("market-price");
      if (!card) return;
      const r = card.getBoundingClientRect(), navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-nav-h")) || 64;
      if (r.top < navH || r.top > window.innerHeight * 0.6) card.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };
  const trade = (symbol: string) => {
    if (!select(symbol)) return;
    requestAnimationFrame(() => document.getElementById("ticket")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  return (
    <section aria-labelledby="markets-heading">
      <MarketsTable
        rows={rows}
        loading={loading}
        selected={market.symbol}
        onSelect={pickRow}
        onTrade={trade}
        stickyTop={navH}
        collapsedRows={6}
        caption="Stalkit perpetual markets"
        toolbar={
          <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h2 id="markets-heading" className="text-lg font-bold text-ink">Markets</h2>
              <p className="text-xs text-dim">
                {LIVE_MARKETS.length} live · mainnet Pyth prices
                {lastUpdatedAt && <span suppressHydrationWarning> · updated {new Date(lastUpdatedAt).toLocaleTimeString()}</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="table-mode">
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
                choice === "private" ? "border-accent/40 bg-accent/10 text-accent-deep" : choice === "fast" ? "border-up/40 bg-up/10 text-up" : "border-line bg-panel text-dim"}`}>
                <span className={`size-1.5 rounded-full ${choice === "private" ? "bg-accent" : choice === "fast" ? "bg-up" : "bg-dim"}`} />
                {EXECUTION_LABEL[choice]}
              </span>
              {standardOnly > 0 && (
                <span className="inline-flex items-center gap-1 text-dim">
                  {standardOnly} Standard only
                  <Hint label="Standard only" doc="standard-only">These markets have no live MagicBlock price right now, so they trade on Solana only.</Hint>
                </span>
              )}
              {rollupOnly > 0 && (
                <span className="inline-flex items-center gap-1 text-dim">
                  {rollupOnly} Fast / Private only
                  <Hint label="Fast / Private only" doc="rollup-only">Nobody keeps a fresh Pyth price for these on Solana, but MagicBlock&apos;s rollups do. Pick one to switch mode.</Hint>
                </span>
              )}
            </div>
          </div>
        }
      />
    </section>
  );
}

/** 24 hour change, from the same public Coinbase data as the chart. */
function useDayChange(product: string | null) {
  const [change, set] = useState<number | null>(null);
  useEffect(() => {
    set(null);
    if (!product) return;
    const ctl = new AbortController();
    fetch(`https://api.exchange.coinbase.com/products/${product}/stats`, { signal: withProbeSignal(ctl.signal) }).then((r) => r.json())
      .then((s) => { const c = (Number(s.last) / Number(s.open) - 1) * 100; if (!ctl.signal.aborted && Number.isFinite(c)) set(c); }).catch(() => {});
    return () => ctl.abort();
  }, [product]);
  return change;
}

function Ticket() {
  const {
    me, publicKey, market, prices, trader,
    agentSession, agentKey, agentReady,
    fastMode, erDelegated, erFreeAddresses, erVenue, erOpenIx,
    privateSetupIncomplete, privateSetupBusy, startPrivateSession,
    ix, send, sendAsAgent, sendEr, sendErAsAgent,
  } = useApp();
  const [long, setLong] = useState(true);
  const [margin, setMargin] = useState("100");
  const [lev, setLev] = useState(Math.min(5, market.maxLeverage));
  const now = useNow(), price = prices[market.address], old = price ? age(price, now) : 0, stale = old > 180;
  const rollupOnly = !!market.rollupOnly, maxPriceAge = rollupOnly ? LAZER_MAX_AGE : maxAgeOf(market);
  const m = Number(margin) || 0, p = price?.price ?? 0, notional = m * lev, fee = (notional * market.feeBps) / 10_000;
  const size = p ? notional / p : 0, free = trader?.collateral ?? 0, cost = m + fee;
  const sessionLive = !!(agentSession && agentKey && agentReady && agentSession.expiresAt > now);
  const overSessionCap = sessionLive && agentSession!.maxMargin > 0 && m > agentSession!.maxMargin;
  const useSession = sessionLive && !overSessionCap;
  const { effective: pendingMode } = useExecutionChoice();
  const erPrice = useErPriceOk(market);
  const erNoPrice = fastMode && erDelegated && erPrice === false;
  const useEr = fastMode && erDelegated && erFreeAddresses.length > 0 && !erNoPrice;
  const erName = erVenue === "private" ? "MagicBlock · Private" : "MagicBlock · Fast";
  const erBlockedForL1 = !fastMode && erDelegated;
  /** Rollup-only markets never trade on Solana: without a rollup route the ticket waits for a session. */
  const needsSession = rollupOnly && !useEr && !erNoPrice && !(fastMode && erDelegated && erFreeAddresses.length === 0);
  /** A private session whose setup stopped halfway has fewer slots than it should: offer to finish it. */
  const finishSetup = fastMode && erDelegated && erVenue === "private" && privateSetupIncomplete && !privateSetupBusy;
  const allSlotsOpen = fastMode && erDelegated && erFreeAddresses.length === 0 && !finishSetup;
  // Entry pays the confidence spread, so size a hair under the cap instead of failing at full leverage.
  const submit = () => {
    const id = new BN(Date.now());
    const adjSize = size * 0.995;
    const optimistic: Position = {
      address: useEr ? erFreeAddresses[0] : positionPda(publicKey!, id).toBase58(), market: market.address, owner: publicKey!.toBase58(),
      pendingOwner: null, transferReadyAt: 0, long, size: adjSize, entry: p, margin: m, openedAt: Math.floor(Date.now() / 1000),
    };
    const order = { id, long, size: qty(adjSize), margin: usd(m), limit: px(p * (long ? 1.01 : 0.99)) };
    if (useEr) {
      if (useSession) {
        return sendErAsAgent(`Open ${long ? "long" : "short"}`, [erOpenIx(agentKey!.publicKey, order, true)], [market.address], { optimistic });
      }
      return sendEr(`Open ${long ? "long" : "short"}`, [erOpenIx(publicKey!, order, false)], [market.address], { optimistic });
    }
    if (useSession) {
      return sendAsAgent(`Open ${long ? "long" : "short"}`, [ix.agentOpen(agentKey!.publicKey, publicKey!, market, order)], [market.address], { optimistic });
    }
    return send(`Open ${long ? "long" : "short"}`, [ix.open(publicKey!, market, order)], [market.address], { optimistic });
  };
  return (
    <Card>
      <ModeSelector />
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
          <span className="inline-flex items-center gap-1">Leverage<Hint label="Leverage" doc="g-leverage">Position size ÷ margin. Gains and losses grow by the same factor.</Hint></span>
          <b className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-sm font-semibold text-accent-deep">{lev}x</b>
        </span>
        <input
          type="range"
          min={1}
          max={market.maxLeverage}
          value={lev}
          onChange={(e) => setLev(Number(e.target.value))}
          aria-label="Leverage"
          className="studio-range mt-1 w-full cursor-pointer"
          style={RANGE_HIT_AREA}
        />
      </label>
      <div className="my-4 rounded-2xl border border-line/70 bg-bg/70 px-3.5 py-2.5">
        <Row k="Execution">
          <span className={`font-sans text-xs font-semibold ${useEr ? "text-up" : "text-dim"}`}>
            {useEr ? `${erName}${useSession ? " + 1-click" : ""}` : rollupOnly ? EXECUTION_LABEL[pendingMode] : `Solana · Standard${useSession ? " + 1-click" : ""}`}
          </span>
        </Row>
        {!useEr && !erDelegated && pendingMode !== "standard" && (fastMode || rollupOnly) && (
          <p className="pb-1 text-right text-[11px] text-dim" data-testid="session-hint">
            {rollupOnly ? `${market.symbol} trades in rollups only: start a ${pendingMode === "private" ? "private" : "Fast"} session below.` : `Uses Solana until you start a ${pendingMode === "private" ? "private" : "Fast"} session.`}
          </p>
        )}
        <Row k={rollupOnly ? "Lazer price" : "Pyth price"}><span suppressHydrationWarning>{price ? price$(p) : "—"}</span></Row>
        {useEr ? (
          <Row k={<>Price age<Hint label="Price age" doc="freshness">In a rollup, trades fill at MagicBlock&apos;s Lazer price, which must be under {LAZER_MAX_AGE} seconds old.</Hint></>}>
            <span className="font-sans text-xs font-semibold text-up">Live in rollup</span>
          </Row>
        ) : (
          <Row k={<>Price age<Hint label="Price age" doc="freshness">{rollupOnly ? "MagicBlock's Lazer price" : "Pyth prices"} must be under {maxPriceAge} seconds old to trade.</Hint></>}>
            <span suppressHydrationWarning className={price ? (old <= 15 ? "text-up" : old <= maxPriceAge - 10 ? "text-ink" : "text-down") : "text-dim"}>
              {price ? `${old}s` : "—"}
            </span>
          </Row>
        )}
        <Row k="Position size">{amount(size)} {market.symbol}</Row>
        <Row k={<>Liquidation price<Hint label="Liquidation price" doc="g-liquidation">If the price reaches this, anyone may close your position.</Hint></>}>{size ? price$(liquidationPrice({ market: market.address, long, entry: p, size, margin: m })) : "—"}</Row>
        <Row k={<>Fee<Hint label="Fee" doc="fees">0.1% of position size, on open and on close.</Hint></>}>{money(fee)} mUSDC</Row>
        <Row k={<>Borrow fee<Hint label="Borrow fee" doc="fees">{+(BORROW_PER_HOUR * 100).toFixed(4)}% of position size per hour while open, paid to the pool.</Hint></>}>{money(notional * BORROW_PER_HOUR)} mUSDC / hour</Row>
      </div>
      {!me ? <ConnectButton className="w-full" /> : (
        <Button tone={long ? "up" : "down"} className="w-full py-3" disabled={privateSetupBusy || (!finishSetup && (m < 1 || cost > free || !p || stale || erBlockedForL1 || erNoPrice || needsSession || allSlotsOpen))} onClick={finishSetup ? () => void startPrivateSession() : submit}>
          {privateSetupBusy ? "Setting up your private session…"
            : finishSetup ? "Finish private setup"
            : stale ? `Waiting for a ${rollupOnly ? "rollup" : "Pyth"} price`
            : erNoPrice ? (rollupOnly ? "Waiting for a rollup price" : "Solana · Standard only for this market")
            : needsSession ? (erDelegated ? `Switch to ${erName} to trade ${market.symbol}` : `Start a ${pendingMode === "private" ? "private" : "Fast"} session to trade`)
            : erBlockedForL1 ? "Settle Fast Mode to trade on Solana"
            : allSlotsOpen ? "All slots open (close one)"
            : cost > free ? "Not enough collateral"
            : `Open ${long ? "long" : "short"}${useEr ? (erVenue === "private" ? " (private)" : " (ER)") : ""}${useSession ? " · 1-click" : ""}`}
        </Button>
      )}
      {finishSetup && <p className="mt-2.5 text-xs text-dim">Your private session setup stopped partway. Finish it to get your position slots; finished steps are skipped.</p>}
      {erNoPrice && (rollupOnly
        ? <p className="mt-2.5 text-xs text-dim">No rollup price for {market.symbol} right now. It trades in Fast and Private only, so wait for MagicBlock&apos;s feed. <DocLink to="rollup-only" /></p>
        : <p className="mt-2.5 text-xs text-dim">No rollup price for {market.symbol} now. Exit your session to trade it. <DocLink to="standard-only" /></p>)}
      {overSessionCap && <p className="mt-2.5 text-xs text-dim">Over session limit ({money(agentSession!.maxMargin)} mUSDC): your wallet will sign.</p>}
      {!rollupOnly && !useEr && price && old > maxPriceAge - 10 && <p className="mt-3 text-xs text-dim">Waiting for the next Pyth price (about once a minute).</p>}
    </Card>
  );
}

/** Below this a wallet can't pay Solana fees (the faucet itself needs ~0.002 SOL for new accounts). */
const MIN_FEE_SOL = 0.003;

/** The wallet's devnet SOL, re-read every 30 s and after each collateral change; null until the first read. */
function useWalletSol(owner: PublicKey | null, bump: unknown) {
  const { connection } = useConnection();
  const [sol, setSol] = useState<number | null>(null);
  useEffect(() => {
    if (!owner) return;
    let live = true;
    const read = () => connection.getBalance(owner).then((l) => { if (live) setSol(l / LAMPORTS_PER_SOL); }, () => {});
    void read();
    const t = setInterval(read, 30_000);
    return () => { live = false; clearInterval(t); };
  }, [connection, owner, bump]);
  return sol;
}

function Account() {
  const { publicKey, trader, balance, erDelegated, commitErSession, ix, send } = useApp();
  const [value, setValue] = useState("");
  const now = useNow(), me = publicKey!, n = Number(value) || 0;
  const sol = useWalletSol(publicKey, trader?.collateral), noSol = sol !== null && sol < MIN_FEE_SOL;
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
      {noSol && (
        <p className="mt-2.5 text-xs text-dim" data-testid="no-sol-hint">
          Your wallet has {sol === 0 ? "no" : "almost no"} devnet SOL for fees. Get some free at{" "}
          <a className="font-semibold text-accent-deep hover:underline" href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>, then claim test money.
        </p>
      )}
      <details className="mt-4 text-sm">
        <summary className="min-h-[44px] flex items-center font-medium text-dim hover:text-ink">Deposit or withdraw</summary>
        <div className="mt-2 space-y-3">
          {erDelegated && <p className="text-xs text-dim">Runs on Solana. Settles your session first.</p>}
          <Field label="Amount" unit="mUSDC" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!n || n > balance} onClick={() => onL1("Deposit", [...setup, ix.deposit(me, usd(n))])}>Deposit</Button>
            {trader?.backup
              ? <Button disabled={!n || n > trader.collateral} onClick={() => onL1("Request withdrawal", [ix.requestWithdraw(me, usd(n))])}>Request withdrawal</Button>
              : <Button disabled={!n || n > (trader?.collateral ?? 0)} onClick={() => onL1("Withdraw", [ix.createTokenAccount(me), ix.withdraw(me, usd(n))])}>Withdraw</Button>}
          </div>
          {trader?.backup && <p className="text-xs text-dim">With a backup set, withdrawals wait out a timelock. <DocLink to="backup" /></p>}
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
