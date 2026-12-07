"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import type { MarketRow, MarketStatus } from "@/components/markets/types";
import { browserRpcUrl } from "@/lib/config";
import { getErConnection } from "@/lib/er";
import { fetchPrices, fetchRollupPrices, getProgram, MARKETS, type Market, type Prices } from "@/lib/perp";
import { probeFetch, withProbeSignal } from "@/lib/probe-abort";

/** Same staleness threshold as app/(app)/trade/page.tsx (`stale = old > 180`). */
export const PRICE_STALE_SEC = 180;

export type Market24hStats = {
  change24h: number | null;
  volume24h: number | null;
};

export type TokenMetaMap = Record<string, { name?: string; logo?: string | null }>;

export type BuildMarketRowsInput = {
  markets?: Market[];
  /** Mark price keyed by market address or symbol (legacy/simple form). */
  marks?: Record<string, number | undefined>;
  /** Full Pyth prices (with clock-adjusted publishedAt) from fetchPrices(), same as trade page. */
  prices?: Prices;
  /** Current timestamp in epoch seconds, used with `prices` for staleness checks. */
  nowSec?: number;
  /** Staleness threshold in seconds (defaults to PRICE_STALE_SEC = 180, matching trade page). */
  staleThresholdSec?: number;
  /** 24h stats keyed by Coinbase product id (e.g. "SOL-USD") or symbol. */
  stats24h: Record<string, Market24hStats | undefined>;
  /** Total open interest in USD, keyed by market address or symbol. */
  openInterest: Record<string, number | undefined>;
  /** Token metadata (from /api/tokens), keyed by symbol. */
  tokens?: TokenMetaMap;
};

/** Parse Coinbase /products/{product}/stats response into 24h % change and USD volume. */
export function parseCoinbaseStats(raw: unknown): Market24hStats {
  if (!raw || typeof raw !== "object") return { change24h: null, volume24h: null };
  const s = raw as Record<string, unknown>;
  const open = Number(s.open);
  const last = Number(s.last);
  const volumeBase = Number(s.volume);

  const change24h =
    Number.isFinite(open) && open > 0 && Number.isFinite(last) && last > 0
      ? ((last / open) - 1) * 100
      : null;

  const volume24h =
    Number.isFinite(volumeBase) && volumeBase >= 0 && Number.isFinite(last) && last > 0
      ? volumeBase * last
      : null;

  return { change24h, volume24h };
}

/** Derive market status from lib/markets.json (`paused`, `lazerId`) and trade-page staleness rules. */
export function resolveMarketStatus(
  m: Pick<Market, "paused" | "lazerId" | "rollupOnly">,
  price: { publishedAt: number } | undefined,
  nowSec: number,
  staleThresholdSec = PRICE_STALE_SEC,
): { status: MarketStatus; statusNote?: string } {
  if (m.paused) {
    return { status: "paused", statusNote: "Price feed paused on devnet" };
  }
  if (price && Number.isFinite(price.publishedAt)) {
    const ageSec = Math.max(0, Math.round(nowSec - price.publishedAt));
    if (ageSec > staleThresholdSec) {
      return {
        status: "paused",
        statusNote: `Price feed stale (${ageSec}s old) — waiting for Pyth update`,
      };
    }
  }
  if (m.rollupOnly) {
    return { status: "rollup-only", statusNote: "MagicBlock Fast and Private only: no fresh Pyth price on Solana" };
  }
  if (!m.lazerId) {
    return {
      status: "standard-only",
      statusNote: "Uses Solana Pyth feed (no MagicBlock Lazer real-time feed)",
    };
  }
  return { status: "live" };
}

/** Pure row builder from lib/markets.json + live Pyth prices, 24h stats, and on-chain OI. */
export function buildMarketRows({
  markets = MARKETS,
  marks = {},
  prices,
  nowSec = Date.now() / 1000,
  staleThresholdSec = PRICE_STALE_SEC,
  stats24h,
  openInterest,
  tokens = {},
}: BuildMarketRowsInput): MarketRow[] {
  return markets.map((m) => {
    const pythPrice = prices?.[m.address];
    const markVal = pythPrice?.price ?? marks[m.address] ?? marks[m.symbol];
    const mark = typeof markVal === "number" && Number.isFinite(markVal) ? markVal : null;

    const stat = (m.chart ? stats24h[m.chart] : undefined) ?? stats24h[m.symbol];
    const change24h = stat?.change24h ?? null;
    const volume24h = stat?.volume24h ?? null;

    const oiVal = openInterest[m.address] ?? openInterest[m.symbol];
    const oi = typeof oiVal === "number" && Number.isFinite(oiVal) ? oiVal : null;

    const tokenMeta = tokens[m.symbol];
    const icon = tokenMeta?.logo ?? undefined;

    const { status, statusNote } = resolveMarketStatus(m, pythPrice, nowSec, staleThresholdSec);

    return {
      symbol: m.symbol,
      name: m.name,
      icon,
      mark,
      change24h,
      volume24h,
      openInterest: oi,
      // Stalkit devnet program has no funding rate mechanism.
      funding: null,
      status,
      statusNote,
    };
  });
}

const MARK_POLL_MS = 2500;
const STATS_POLL_MS = 60_000;
const OI_POLL_MS = 30_000;
const COINBASE_BATCH_SIZE = 3;
const COINBASE_BATCH_DELAY_MS = 160;

async function fetchCoinbaseStatsBatch(
  products: string[],
  signal: AbortSignal,
): Promise<Record<string, Market24hStats>> {
  const result: Record<string, Market24hStats> = {};
  for (let i = 0; i < products.length; i += COINBASE_BATCH_SIZE) {
    if (signal.aborted) break;
    const batch = products.slice(i, i + COINBASE_BATCH_SIZE);
    await Promise.all(
      batch.map(async (product) => {
        try {
          const res = await fetch(
            `https://api.exchange.coinbase.com/products/${encodeURIComponent(product)}/stats`,
            { signal },
          );
          if (!res.ok) return;
          const json = await res.json();
          result[product] = parseCoinbaseStats(json);
        } catch {
          // Network or abort: leave missing -> renders as "—"
        }
      }),
    );
    if (i + COINBASE_BATCH_SIZE < products.length && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, COINBASE_BATCH_DELAY_MS);
        const onAbort = () => {
          clearTimeout(t);
          resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
  }
  return result;
}

async function fetchOnChainOpenInterest(markets: Market[]): Promise<Record<string, number>> {
  const conn = new Connection(browserRpcUrl(), { commitment: "confirmed", fetch: probeFetch });
  const program = getProgram(conn);
  const pubkeys = markets.map((m) => new PublicKey(m.address));
  const infos = await conn.getMultipleAccountsInfo(pubkeys, "confirmed");
  const out: Record<string, number> = {};
  for (let i = 0; i < markets.length; i++) {
    const info = infos[i];
    if (!info?.data) continue;
    try {
      const decoded = program.coder.accounts.decode("market", info.data) as {
        oiLong?: { toNumber?: () => number } | bigint | number;
        oiShort?: { toNumber?: () => number } | bigint | number;
      };
      const oiLong =
        typeof decoded.oiLong === "object" && decoded.oiLong?.toNumber
          ? decoded.oiLong.toNumber()
          : Number(decoded.oiLong ?? 0);
      const oiShort =
        typeof decoded.oiShort === "object" && decoded.oiShort?.toNumber
          ? decoded.oiShort.toNumber()
          : Number(decoded.oiShort ?? 0);
      if (Number.isFinite(oiLong) && Number.isFinite(oiShort)) {
        out[markets[i].address] = (oiLong + oiShort) / 1e6;
      }
    } catch {
      // Skip undecodable account
    }
  }
  return out;
}

export type UseMarketRowsResult = {
  rows: MarketRow[];
  loading: boolean;
  lastUpdatedAt: number | null;
};

/**
 * Live markets data hook for MarketsTable.
 * - Polls /api/oracle/price every 2.5s while the tab is visible (pauses on visibilitychange).
 * - Polls Coinbase /products/{product}/stats every 60s (throttled in small batches).
 * - Decodes on-chain Market accounts for Open Interest every 30s (single getMultipleAccountsInfo).
 * - Fetches token icons once from /api/tokens.
 * - Never invents numbers: unavailable fields remain null ("—").
 */
export function useMarketRows(opts: { prices?: Prices } = {}): UseMarketRowsResult {
  const external = opts.prices;
  const [polled, setPrices] = useState<Prices>({});
  const prices = external ?? polled;
  const [stats24h, setStats24h] = useState<Record<string, Market24hStats | undefined>>({});
  const [openInterest, setOpenInterest] = useState<Record<string, number | undefined>>({});
  const [tokens, setTokens] = useState<TokenMetaMap>({});
  const [loading, setLoading] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 1. Token icons (fetched once, aborted on unmount or pagehide)
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/tokens", { signal: withProbeSignal(controller.signal) })
      .then((r) => (r.ok ? r.json() : {}))
      .then((data: TokenMetaMap) => {
        if (mountedRef.current && data && typeof data === "object") setTokens(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // 2. Mark prices: poll every ~2.5s while tab is visible, unless the caller already has a live price feed
  //    (on /trade the app-state prices are the one source the ticket uses too).
  const hasExternal = external !== undefined;
  useEffect(() => {
    if (hasExternal) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;

    const pollMarks = async () => {
      if (inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        // Signed Pyth prices and the rollup-only markets' Lazer prices fail independently; keep the last of each.
        const [signed, rollup] = await Promise.allSettled([fetchPrices(), fetchRollupPrices(getErConnection())]);
        if (!mountedRef.current) return;
        if (signed.status === "rejected" && rollup.status === "rejected") throw signed.reason;
        setPrices((prev) => ({ ...prev, ...(signed.status === "fulfilled" ? signed.value : {}), ...(rollup.status === "fulfilled" ? rollup.value : {}) }));
        setLastUpdatedAt(Date.now());
      } catch {
        // Keep last known prices on transient error
      } finally {
        inFlight = false;
        if (mountedRef.current) setLoading(false);
      }
    };

    const start = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(pollMarks, MARK_POLL_MS);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        pollMarks();
        start();
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    pollMarks();
    start();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasExternal]);

  // External prices: loading ends with the first non-empty snapshot; stamp each update.
  useEffect(() => {
    if (!external || Object.keys(external).length === 0) return;
    setLastUpdatedAt(Date.now());
    setLoading(false);
  }, [external]);

  // 3. 24h change & volume from Coinbase (throttled, every 60s while visible)
  useEffect(() => {
    const products = MARKETS.map((m) => m.chart).filter((c): c is string => !!c);
    if (products.length === 0) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let controller = new AbortController();

    const pollStats = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      controller.abort();
      controller = new AbortController();
      const batch = await fetchCoinbaseStatsBatch(products, withProbeSignal(controller.signal));
      if (mountedRef.current && Object.keys(batch).length > 0) {
        setStats24h((prev) => ({ ...prev, ...batch }));
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (!timer) timer = setInterval(pollStats, STATS_POLL_MS);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    pollStats();
    timer = setInterval(pollStats, STATS_POLL_MS);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // 4. On-chain Open Interest from devnet Market accounts (single batched RPC call, every 30s)
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const pollOi = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const oi = await fetchOnChainOpenInterest(MARKETS);
        if (mountedRef.current && Object.keys(oi).length > 0) {
          setOpenInterest(oi);
        }
      } catch {
        // RPC unavailable: leave OI as null ("—")
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (!timer) timer = setInterval(pollOi, OI_POLL_MS);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    pollOi();
    timer = setInterval(pollOi, OI_POLL_MS);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const rows = useMemo(
    () =>
      buildMarketRows({
        markets: MARKETS,
        prices,
        nowSec: (lastUpdatedAt ?? Date.now()) / 1000,
        stats24h,
        openInterest,
        tokens,
      }),
    [prices, lastUpdatedAt, stats24h, openInterest, tokens],
  );

  return { rows, loading, lastUpdatedAt };
}
