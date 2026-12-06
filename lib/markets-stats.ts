"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import type { MarketRow } from "@/components/markets/types";
import { browserRpcUrl } from "@/lib/config";
import { fetchSigned } from "@/lib/oracle";
import { getProgram, MARKETS, type Market } from "@/lib/perp";

export type Market24hStats = {
  change24h: number | null;
  volume24h: number | null;
};

export type TokenMetaMap = Record<string, { name?: string; logo?: string | null }>;

export type BuildMarketRowsInput = {
  markets?: Market[];
  /** Mark price keyed by market address or symbol. */
  marks: Record<string, number | undefined>;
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

/** Pure row builder from lib/markets.json + live oracle, 24h stats, and on-chain OI. */
export function buildMarketRows({
  markets = MARKETS,
  marks,
  stats24h,
  openInterest,
  tokens = {},
}: BuildMarketRowsInput): MarketRow[] {
  return markets.map((m) => {
    const markVal = marks[m.address] ?? marks[m.symbol];
    const mark = typeof markVal === "number" && Number.isFinite(markVal) ? markVal : null;

    const stat = (m.chart ? stats24h[m.chart] : undefined) ?? stats24h[m.symbol];
    const change24h = stat?.change24h ?? null;
    const volume24h = stat?.volume24h ?? null;

    const oiVal = openInterest[m.address] ?? openInterest[m.symbol];
    const oi = typeof oiVal === "number" && Number.isFinite(oiVal) ? oiVal : null;

    const tokenMeta = tokens[m.symbol];
    const icon = tokenMeta?.logo ?? undefined;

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
      status: m.paused ? "paused" : "live",
      statusNote: m.paused ? "Price feed paused on devnet" : undefined,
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
      await new Promise((r) => setTimeout(r, COINBASE_BATCH_DELAY_MS));
    }
  }
  return result;
}

async function fetchOnChainOpenInterest(markets: Market[]): Promise<Record<string, number>> {
  const conn = new Connection(browserRpcUrl(), "confirmed");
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
export function useMarketRows(): UseMarketRowsResult {
  const [marks, setMarks] = useState<Record<string, number | undefined>>({});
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

  // 1. Token icons (fetched once)
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/tokens", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : {}))
      .then((data: TokenMetaMap) => {
        if (mountedRef.current && data && typeof data === "object") setTokens(data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // 2. Mark prices: poll every ~2.5s while tab is visible
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let inFlight = false;

    const pollMarks = async () => {
      if (inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const signed = await fetchSigned();
        if (!mountedRef.current) return;
        const next: Record<string, number> = {};
        for (const s of signed) {
          const val = Number(s.price) * 10 ** s.expo;
          if (Number.isFinite(val)) {
            next[s.market] = val;
            next[s.symbol] = val;
          }
        }
        setMarks(next);
        setLastUpdatedAt(Date.now());
      } catch {
        // Keep last known marks on transient error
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
  }, []);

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
      const batch = await fetchCoinbaseStatsBatch(products, controller.signal);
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
    () => buildMarketRows({ markets: MARKETS, marks, stats24h, openInterest, tokens }),
    [marks, stats24h, openInterest, tokens],
  );

  return { rows, loading, lastUpdatedAt };
}
