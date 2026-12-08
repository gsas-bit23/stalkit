import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import markets from "@/lib/markets.json";

const ROOT = resolve(import.meta.dirname, "..");
const list = (Array.isArray(markets) ? markets : (markets as { markets: { symbol: string }[] }).markets) as { symbol: string }[];

describe("market logos", () => {
  it("every market has a bundled icon, so none falls back to letters", () => {
    const src = readFileSync(resolve(ROOT, "lib/server/mainnet.ts"), "utf8");
    const bundled = src.match(/LOCAL_LOGOS = new Set\(\[([^\]]+)\]/)![1];
    for (const { symbol } of list) {
      expect(bundled, `${symbol} missing from LOCAL_LOGOS`).toContain(`"${symbol}"`);
      expect(existsSync(resolve(ROOT, `public/tokens/${symbol.toLowerCase()}.webp`)), `${symbol} icon file`).toBe(true);
    }
  });
});
