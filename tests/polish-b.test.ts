import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { abortProbes, probeSignal, withProbeSignal } from "../lib/probe-abort";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("probe abort", () => {
  it("aborts in-flight probes and re-arms a fresh signal", () => {
    const before = probeSignal();
    expect(before.aborted).toBe(false);
    abortProbes();
    expect(before.aborted).toBe(true);
    expect(probeSignal().aborted).toBe(false);
  });
  it("combines a caller signal with the probe signal", () => {
    const own = new AbortController();
    const s = withProbeSignal(own.signal);
    own.abort();
    expect(s.aborted).toBe(true);
    const s2 = withProbeSignal();
    abortProbes();
    expect(s2.aborted).toBe(true);
  });
  it("the ER connection, price prefetch and fee hint use it", () => {
    expect(src("lib/er.ts")).toContain("fetch: probeFetch");
    const app = src("components/app-state.tsx");
    expect(app).toContain('fetchSigned("", undefined, probeSignal())');
    expect(app).toContain('prefetchPriorityFee("", probeSignal())');
    expect(app).toMatch(/addEventListener\("pagehide", abortProbes\)/);
  });
});

describe("shell + trade mobile polish", () => {
  const shell = src("components/shell.tsx");
  it("mobile/tablet header pins the brand bar + nav; badges strip scrolls away up to 1023px", () => {
    expect(shell).toContain("(max-width: 1023.98px)");
    expect(shell).toMatch(/order-first[^"]*lg:order-none/);
    expect(shell).toContain('root.style.setProperty("--app-nav-h"');
  });
  it("nav centres the active tab and fades its scrollable edges", () => {
    expect(shell).toContain('[aria-current="page"]');
    expect(shell).toContain("maskImage");
  });
  it("footer link and /trade controls are >= 44px on mobile/tablet", () => {
    expect(shell).toMatch(/footer[\s\S]*min-h-\[44px\][\s\S]*How privacy works/);
    expect(src("components/chart.tsx")).toContain("min-h-[44px] min-w-[44px]");
    expect(src("app/(app)/trade/page.tsx")).toContain("height: 44");
    expect(src("components/markets/markets-table.module.css")).toMatch(/max-width: 1023\.98px[\s\S]*mobileSortChip[\s\S]*min-height: 44px/);
  });
  it("badges stay exact", () => {
    for (const b of ["Solana · Standard", "MagicBlock · Fast", "MagicBlock · Private"]) expect(shell).toContain(b);
    expect(shell.toLowerCase()).not.toContain("anonymous");
  });
  it("QA2 polish invariants: mode copy, 1024px markets card layout, dark landing teaser, nowrap CTA, abort wiring", () => {
    const modes = src("lib/trade-modes.ts");
    expect(modes).toContain("Positions hidden in a TEE rollup");
    expect(modes).toContain("~200 ms end-to-end (~10 ms rollup block)");
    expect(src("components/privacy/execution-card.tsx")).toContain("~200 ms end-to-end (~10 ms rollup block)");
    const mtCss = src("components/markets/markets-table.module.css");
    expect(mtCss).toContain("@media (min-width: 1024px)");
    expect(mtCss).toContain('.root[data-surface="dark"]');
    expect(mtCss).toMatch(/\.seeAllLink\s*\{[\s\S]*white-space:\s*nowrap/);
    expect(src("components/landing/MarketsTeaser.tsx")).not.toContain('surface="dark"'); // light, like the app
    expect(src("lib/markets-stats.ts")).toContain("withProbeSignal");
  });
});
