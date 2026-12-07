/** Pure helpers for the /trade execution-mode selector and the markets table gating.
 *  One rule for both: a market can trade in MagicBlock · Fast / Private only while the rollup has a live,
 *  program-accepted price for it (checked with `feedStatus(er, market, "er")`). Unknown (not yet checked)
 *  is treated as allowed, exactly like the ticket's submit guard. */
import { EXECUTION_LABEL, type ExecutionMode } from "@/lib/private-er";

export type { ExecutionMode };
export const MODES: readonly ExecutionMode[] = ["private", "fast", "standard"] as const;

export const MODE_SHORT: Record<ExecutionMode, string> = { private: "Private", fast: "Fast", standard: "Standard" };

/** One-line helper under each segment. Private hides positions, not wallets. */
export const MODE_HELPER: Record<ExecutionMode, string> = {
  private: "Positions hidden in a TEE rollup",
  fast: "~600 ms end-to-end (~10 ms rollup block)",
  standard: "Plain Solana, everything public",
};

/** What other people can see, per mode (short list for the ticket disclosure). */
export const MODE_VISIBILITY: Record<ExecutionMode, { hidden: string[]; visible: string[] }> = {
  private: {
    hidden: ["Position size, side and entry", "Margin, liquidation price and PnL"],
    visible: ["Your wallet address", "That you use Stalkit", "Net balance and per-market totals when you exit"],
  },
  fast: {
    hidden: [],
    visible: ["Your wallet address", "Every position, size and PnL (readable on the public rollup)"],
  },
  standard: {
    hidden: [],
    visible: ["Your wallet address", "Every trade and position on Solana"],
  },
};

/** `?mode=private|fast|standard` (case-insensitive, trimmed). Anything else → null. */
export function parseModeParam(v: string | null | undefined): ExecutionMode | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return (MODES as readonly string[]).includes(s) ? (s as ExecutionMode) : null;
}

/** `?market=SOL` (case-insensitive symbol, optional `-PERP` suffix). Paused markets are not selectable. */
export function parseMarketParam<M extends { symbol: string; paused?: boolean }>(v: string | null | undefined, markets: readonly M[]): M | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toUpperCase().replace(/-PERP$/, "");
  if (!s) return null;
  const m = markets.find((x) => x.symbol.toUpperCase() === s);
  return m && !m.paused ? m : null;
}

export type ModeGate = { ok: true } | { ok: false; reason: string };

/** Can `market` trade in `mode`? `erPriceOk` is the latest rollup feed check (null = not checked yet). */
type GateMarket = { symbol: string; paused?: boolean; rollupOnly?: boolean };

/** Can `market` trade in `mode`? `erPriceOk` is the latest rollup feed check (null = not checked yet).
 *  Rollup-only markets (HYPE, RAY) have no fresh Solana Pyth price, so they never trade in Standard. */
export function modeGate(mode: ExecutionMode, market: GateMarket, erPriceOk: boolean | null | undefined): ModeGate {
  if (market.paused) return { ok: false, reason: `${market.symbol} is paused on devnet` };
  if (mode === "standard") {
    return market.rollupOnly ? { ok: false, reason: `${market.symbol} trades in ${EXECUTION_LABEL.fast} and ${EXECUTION_LABEL.private} only.` } : { ok: true };
  }
  if (erPriceOk === false) {
    return market.rollupOnly
      ? { ok: false, reason: `${market.symbol} has no live price inside MagicBlock rollups right now. Try again shortly.` }
      : { ok: false, reason: `${market.symbol} has no live price inside MagicBlock rollups right now. ${EXECUTION_LABEL.standard} only.` };
  }
  return { ok: true };
}

export type RowStatus = { status: "live" | "paused" | "standard-only" | "rollup-only"; statusNote?: string };

/** Table row status for the current mode: paused wins; in Fast/Private, markets the rollup cannot price are
 *  "standard-only" (or "paused" if they are rollup-only); in Standard, rollup-only markets are "rollup-only". */
export function rowStatusForMode(
  base: { status?: RowStatus["status"]; statusNote?: string },
  mode: ExecutionMode,
  market: GateMarket,
  erPriceOk: boolean | null | undefined,
): RowStatus {
  if (base.status === "paused") return { status: "paused", statusNote: base.statusNote };
  const g = modeGate(mode, market, erPriceOk);
  if (!g.ok) {
    if (market.paused || (market.rollupOnly && mode !== "standard")) return { status: "paused", statusNote: g.reason };
    return { status: market.rollupOnly ? "rollup-only" : "standard-only", statusNote: g.reason };
  }
  return { status: "live" };
}

/** Rebuilds a `/trade` query string with `market` and `mode`, keeping unrelated params. */
export function tradeSearch(current: string, patch: { market?: string | null; mode?: ExecutionMode | null }): string {
  const q = new URLSearchParams(current.startsWith("?") ? current.slice(1) : current);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Writes `market` / `mode` into the URL while on /trade (user actions only, so a remount never overwrites
 *  the deep link it arrived with). */
export function syncTradeUrl(patch: { market?: string | null; mode?: ExecutionMode | null }) {
  if (typeof window === "undefined" || window.location.pathname !== "/trade") return;
  const next = tradeSearch(window.location.search, patch);
  if (next !== window.location.search) window.history.replaceState(window.history.state, "", `${window.location.pathname}${next}${window.location.hash}`);
}
