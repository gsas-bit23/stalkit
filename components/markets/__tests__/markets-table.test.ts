import { describe, expect, it } from "vitest";
import {
  DASH,
  NO_FUNDING_TOOLTIP,
  formatChange,
  formatCompactUsd,
  formatFunding,
  formatPrice,
  sortMarketRows,
} from "../format";
import type { MarketRow } from "../types";
import {
  PRICE_STALE_SEC,
  buildMarketRows,
  parseCoinbaseStats,
  resolveMarketStatus,
} from "@/lib/markets-stats";
import { MARKETS } from "@/lib/perp";

describe("markets table formatters", () => {
  it("formats prices with sensible decimals per magnitude", () => {
    expect(formatPrice(null)).toBe(DASH);
    expect(formatPrice(undefined)).toBe(DASH);
    expect(formatPrice(Number.NaN)).toBe(DASH);
    expect(formatPrice(0)).toBe("$0.00");
    expect(formatPrice(84120.5)).toBe("$84,120.50");
    expect(formatPrice(142.349)).toBe("$142.35");
    expect(formatPrice(0.28451)).toBe("$0.2845");
    expect(formatPrice(0.0004123)).toBe("$0.0004123");
  });

  it("formats 24h change with direction, sign, and chevron", () => {
    expect(formatChange(null)).toMatchObject({ text: DASH, direction: "flat", chevron: "" });
    expect(formatChange(2.934)).toMatchObject({ text: "+2.93%", direction: "up", chevron: "▲" });
    expect(formatChange(-1.468)).toMatchObject({ text: "−1.47%", direction: "down", chevron: "▼" });
    expect(formatChange(0)).toMatchObject({ text: "0.00%", direction: "flat", chevron: "" });
  });

  it("formats compact USD notional and volume", () => {
    expect(formatCompactUsd(null)).toBe(DASH);
    expect(formatCompactUsd(0)).toBe("$0");
    expect(formatCompactUsd(0.001)).toBe("$0");
    expect(formatCompactUsd(42.5)).toBe("$42.50");
    expect(formatCompactUsd(464_730)).toBe("$464.73K");
    expect(formatCompactUsd(1_204_000)).toBe("$1.20M");
    expect(formatCompactUsd(3_450_000_000)).toBe("$3.45B");
  });

  it("formats funding and falls back cleanly when unavailable on devnet", () => {
    expect(formatFunding(null)).toEqual({
      text: DASH,
      direction: "flat",
      note: NO_FUNDING_TOOLTIP,
      available: false,
    });
    expect(formatFunding({ rate: 0.0013, intervalLabel: "1h" })).toEqual({
      text: "+0.0013%",
      direction: "up",
      note: "Longs pay shorts (1h)",
      available: true,
    });
    expect(formatFunding({ rate: -0.0071, intervalLabel: "1h" })).toEqual({
      text: "−0.0071%",
      direction: "down",
      note: "Shorts pay longs (1h)",
      available: true,
    });
  });
});

describe("sortMarketRows", () => {
  const sample: MarketRow[] = [
    { symbol: "SOL", name: "Solana", mark: 150, change24h: 2.5, volume24h: 5_000_000, openInterest: 1_000_000, funding: null },
    { symbol: "BTC", name: "Bitcoin", mark: 90000, change24h: -1.2, volume24h: 15_000_000, openInterest: null, funding: null },
    { symbol: "JUP", name: "Jupiter", mark: 0.85, change24h: null, volume24h: null, openInterest: 250_000, funding: null },
  ];

  it("sorts descending and keeps null values at the bottom", () => {
    const byVol = sortMarketRows(sample, "volume24h", "desc");
    expect(byVol.map((r) => r.symbol)).toEqual(["BTC", "SOL", "JUP"]);

    const byVolAsc = sortMarketRows(sample, "volume24h", "asc");
    expect(byVolAsc.map((r) => r.symbol)).toEqual(["SOL", "BTC", "JUP"]);
  });

  it("sorts open interest with missing values last", () => {
    const byOi = sortMarketRows(sample, "openInterest", "desc");
    expect(byOi.map((r) => r.symbol)).toEqual(["SOL", "JUP", "BTC"]);
  });
});

describe("markets-stats builders", () => {
  it("parses Coinbase product stats into 24h change and USD volume", () => {
    const parsed = parseCoinbaseStats({ open: "100", last: "105", volume: "2000" });
    expect(parsed.change24h).toBeCloseTo(5, 6);
    expect(parsed.volume24h).toBeCloseTo(210_000, 6);

    expect(parseCoinbaseStats({ open: "0", last: "100", volume: "10" })).toEqual({
      change24h: null,
      volume24h: 1000,
    });
    expect(parseCoinbaseStats(null)).toEqual({ change24h: null, volume24h: null });
  });

  it("builds MarketRows from lib/markets.json without inventing missing data", () => {
    const sol = MARKETS.find((m) => m.symbol === "SOL")!;
    const hype = MARKETS.find((m) => m.symbol === "HYPE")!;

    const rows = buildMarketRows({
      markets: [sol, hype],
      marks: { [sol.address]: 148.25 },
      stats24h: { "SOL-USD": { change24h: 3.14, volume24h: 12_500_000 } },
      openInterest: { [sol.address]: 420_000 },
      tokens: { SOL: { name: "Solana", logo: "/api/image?url=sol" } },
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      symbol: "SOL",
      name: "Solana",
      icon: "/api/image?url=sol",
      mark: 148.25,
      change24h: 3.14,
      volume24h: 12_500_000,
      openInterest: 420_000,
      funding: null,
      status: "live",
    });
    expect(rows[1]).toMatchObject({
      symbol: "HYPE",
      mark: null,
      change24h: null,
      volume24h: null,
      openInterest: null,
      funding: null,
      status: "rollup-only",
    });
  });

  it("derives live, standard-only, and stale/paused status from lib/markets.json and trade-page staleness", () => {
    const sol = MARKETS.find((m) => m.symbol === "SOL")!;
    const jitosol = MARKETS.find((m) => m.symbol === "JITOSOL")!;
    const ray = MARKETS.find((m) => m.symbol === "RAY")!;
    const nowSec = 1_750_000_000;

    // Fresh Lazer market -> live
    expect(resolveMarketStatus(sol, { publishedAt: nowSec - 10 }, nowSec)).toEqual({
      status: "live",
    });

    // Fresh non-Lazer market (no lazerId in lib/markets.json) -> standard-only
    expect(jitosol.lazerId).toBeUndefined();
    expect(resolveMarketStatus(jitosol, { publishedAt: nowSec - 10 }, nowSec)).toMatchObject({
      status: "standard-only",
    });

    // Rollup-only in lib/markets.json (no fresh Solana Pyth price) -> rollup-only
    expect(ray.rollupOnly).toBe(true);
    expect(resolveMarketStatus(ray, { publishedAt: nowSec - 5 }, nowSec)).toMatchObject({
      status: "rollup-only",
    });
    // Paused -> paused regardless of price
    expect(resolveMarketStatus({ ...ray, paused: true }, { publishedAt: nowSec - 5 }, nowSec)).toMatchObject({
      status: "paused",
    });

    // Stale price (> 180s, matching trade/page.tsx) -> paused
    const stale = resolveMarketStatus(
      sol,
      { publishedAt: nowSec - PRICE_STALE_SEC - 15 },
      nowSec,
    );
    expect(stale.status).toBe("paused");
    expect(stale.statusNote).toContain("stale");

    // buildMarketRows reads from Prices map (same shape as fetchPrices / app-state)
    const rows = buildMarketRows({
      markets: [sol, jitosol],
      prices: {
        [sol.address]: { price: 151.4, conf: 0.05, publishedAt: nowSec - 12 },
        [jitosol.address]: { price: 175.2, conf: 0.08, publishedAt: nowSec - 15 },
      },
      nowSec,
      stats24h: {},
      openInterest: {},
    });
    expect(rows[0]).toMatchObject({ symbol: "SOL", mark: 151.4, status: "live" });
    expect(rows[1]).toMatchObject({ symbol: "JITOSOL", mark: 175.2, status: "standard-only" });
  });
});
