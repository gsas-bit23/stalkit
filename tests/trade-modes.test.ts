import { describe, expect, it } from "vitest";
import { collapseRows } from "@/components/markets/format";
import { MARKETS } from "@/lib/perp";
import { EXECUTION_LABEL } from "@/lib/private-er";
import { MODE_VISIBILITY, modeGate, parseMarketParam, parseModeParam, rowStatusForMode, tradeSearch } from "@/lib/trade-modes";

const SOL = { symbol: "SOL" };
const PAUSED = { symbol: "HYPE", paused: true };

describe("?mode= parsing", () => {
  it("accepts the three modes, case-insensitive and trimmed", () => {
    expect(parseModeParam("private")).toBe("private");
    expect(parseModeParam("FAST")).toBe("fast");
    expect(parseModeParam(" Standard ")).toBe("standard");
  });
  it("rejects anything else", () => {
    for (const v of [null, undefined, "", "public", "er", "private;", "tee", "1"]) expect(parseModeParam(v as string)).toBeNull();
  });
});

describe("?market= parsing", () => {
  it("finds live markets by symbol, with or without -PERP", () => {
    expect(parseMarketParam("SOL", MARKETS)?.symbol).toBe("SOL");
    expect(parseMarketParam("btc", MARKETS)?.symbol).toBe("BTC");
    expect(parseMarketParam("eth-perp", MARKETS)?.symbol).toBe("ETH");
  });
  it("never selects paused or unknown markets", () => {
    const paused = MARKETS.filter((m) => m.paused);
    expect(paused.length).toBeGreaterThan(0);
    for (const m of paused) expect(parseMarketParam(m.symbol, MARKETS)).toBeNull();
    expect(parseMarketParam("DOGE", MARKETS)).toBeNull();
    expect(parseMarketParam("", MARKETS)).toBeNull();
    expect(parseMarketParam(null, MARKETS)).toBeNull();
  });
});

describe("modeGate", () => {
  it("Standard is always available for live markets", () => {
    expect(modeGate("standard", SOL, false)).toEqual({ ok: true });
    expect(modeGate("standard", SOL, null)).toEqual({ ok: true });
  });
  it("Fast/Private need a live rollup price; unknown counts as allowed (same as the submit guard)", () => {
    for (const mode of ["fast", "private"] as const) {
      expect(modeGate(mode, SOL, true).ok).toBe(true);
      expect(modeGate(mode, SOL, null).ok).toBe(true);
      const g = modeGate(mode, { symbol: "ETH" }, false);
      expect(g.ok).toBe(false);
      if (!g.ok) {
        expect(g.reason).toContain("ETH");
        expect(g.reason).toContain(EXECUTION_LABEL.standard);
      }
    }
  });
  it("paused markets are unavailable in every mode", () => {
    for (const mode of ["fast", "private", "standard"] as const) expect(modeGate(mode, PAUSED, true).ok).toBe(false);
  });
});

describe("rowStatusForMode", () => {
  it("marks standard-only rows only in Fast/Private", () => {
    expect(rowStatusForMode({ status: "standard-only" }, "standard", SOL, false)).toEqual({ status: "live" });
    expect(rowStatusForMode({ status: "live" }, "fast", { symbol: "ETH" }, false).status).toBe("standard-only");
    expect(rowStatusForMode({ status: "live" }, "private", { symbol: "ETH" }, false).status).toBe("standard-only");
    expect(rowStatusForMode({ status: "live" }, "private", SOL, true)).toEqual({ status: "live" });
  });
  it("paused (e.g. stale price) always wins and keeps its note", () => {
    expect(rowStatusForMode({ status: "paused", statusNote: "stale" }, "fast", SOL, true)).toEqual({ status: "paused", statusNote: "stale" });
    expect(rowStatusForMode({ status: "live" }, "standard", PAUSED, true).status).toBe("paused");
  });
});

describe("tradeSearch", () => {
  it("sets, replaces and deletes params, keeping others", () => {
    expect(tradeSearch("", { market: "SOL", mode: "fast" })).toBe("?market=SOL&mode=fast");
    expect(tradeSearch("?market=BTC&ref=x", { market: "ETH" })).toBe("?market=ETH&ref=x");
    expect(tradeSearch("?market=BTC&mode=fast", { mode: null })).toBe("?market=BTC");
    expect(tradeSearch("?mode=fast", { mode: null })).toBe("");
  });
});

describe("collapseRows", () => {
  const rows = "ABCDEFGHIJ".split("").map((symbol) => ({ symbol }));
  it("shows the first n rows", () => {
    expect(collapseRows(rows, 6).map((r) => r.symbol).join("")).toBe("ABCDEF");
    expect(collapseRows(rows, 20)).toHaveLength(10);
  });
  it("keeps the selected row visible", () => {
    expect(collapseRows(rows, 6, "C").map((r) => r.symbol).join("")).toBe("ABCDEF");
    expect(collapseRows(rows, 6, "I").map((r) => r.symbol).join("")).toBe("ABCDEI");
    expect(collapseRows(rows, 6, "ZZ").map((r) => r.symbol).join("")).toBe("ABCDEF");
  });
});

describe("mode copy", () => {
  it("private hides amounts, not wallets; never says anonymous", () => {
    expect(MODE_VISIBILITY.private.visible.join(" ")).toMatch(/wallet address/i);
    expect(JSON.stringify(MODE_VISIBILITY)).not.toMatch(/anonym/i);
  });
});
