"use client";

import { useEffect, useMemo, useState } from "react";
import { MarketsTable, useMarketRows, type MarketRow } from "@/components/markets";

type FilterKind = "all" | "live" | "paused";

export default function MarketsPreviewPage() {
  const { rows: liveRows, loading: liveLoading, lastUpdatedAt } = useMarketRows();
  const [selected, setSelected] = useState<string>("SOL");
  const [lastTraded, setLastTraded] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [simulateTicks, setSimulateTicks] = useState(false);
  const [forceSkeleton, setForceSkeleton] = useState(false);
  const [simOffsets, setSimOffsets] = useState<Record<string, { markMul: number; chgDelta: number }>>({});
  const [navHeight, setNavHeight] = useState<number | undefined>(undefined);

  // Measure the app shell header height so sticky thead sits flush under it at all viewports.
  useEffect(() => {
    const header = document.querySelector("header");
    if (!header) return;
    const update = () => {
      const h = Math.round(header.getBoundingClientRect().height);
      if (h > 0) setNavHeight(h);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  // Local-only simulated ticks for previewing cell flashes when prices are quiet.
  useEffect(() => {
    if (!simulateTicks) {
      setSimOffsets({});
      return;
    }
    const tick = () => {
      setSimOffsets((prev) => {
        const next = { ...prev };
        // Perturb 3-4 live markets each tick so individual cells flash without lighting up the whole table
        const candidates = liveRows.filter((r) => r.status !== "paused" && r.mark !== null);
        if (candidates.length === 0) return prev;
        const count = Math.min(4, candidates.length);
        for (let i = 0; i < count; i++) {
          const pick = candidates[Math.floor(Math.random() * candidates.length)];
          const dir = Math.random() > 0.48 ? 1 : -1;
          const step = 1 + dir * (0.0008 + Math.random() * 0.0025);
          const curMul = prev[pick.symbol]?.markMul ?? 1;
          const curChg = prev[pick.symbol]?.chgDelta ?? 0;
          next[pick.symbol] = {
            markMul: Math.max(0.95, Math.min(1.05, curMul * step)),
            chgDelta: Number((curChg + dir * (0.05 + Math.random() * 0.15)).toFixed(2)),
          };
        }
        return next;
      });
    };
    tick();
    const id = setInterval(tick, 1400);
    return () => clearInterval(id);
  }, [simulateTicks, liveRows]);

  const effectiveRows: MarketRow[] = useMemo(() => {
    const withSim = liveRows.map((row) => {
      if (!simulateTicks) return row;
      const off = simOffsets[row.symbol];
      if (!off) return row;
      return {
        ...row,
        mark: row.mark !== null ? row.mark * off.markMul : null,
        change24h: row.change24h !== null ? row.change24h + off.chgDelta : null,
      };
    });

    if (filter === "live") return withSim.filter((r) => r.status !== "paused");
    if (filter === "paused") return withSim.filter((r) => r.status === "paused");
    return withSim;
  }, [liveRows, simulateTicks, simOffsets, filter]);

  const handleTrade = (symbol: string) => {
    setSelected(symbol);
    setLastTraded(symbol);
  };

  return (
    <div className="space-y-8 pb-24">
      <div className="studio-card flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
              <span className="size-1.5 rounded-full bg-up" />
              Markets Table Preview
            </span>
            {simulateTicks && (
              <span className="inline-flex items-center rounded-full border border-warn/35 bg-[#FFF4E2] px-2.5 py-0.5 text-xs font-semibold text-[#8F5A0E]">
                Simulated ticks active
              </span>
            )}
            {lastUpdatedAt && (
              <span className="font-mono text-xs text-dim" suppressHydrationWarning>
                Oracle updated {new Date(lastUpdatedAt).toLocaleTimeString()}
              </span>
            )}
          </div>
          <h1 className="mt-1.5 text-xl font-bold text-ink sm:text-2xl">
            Live Perpetual Markets
          </h1>
          <p className="mt-0.5 text-sm text-dim">
            Isolated preview route for Soft Studio markets table (Phase 1.1). Selected:{" "}
            <span className="font-mono font-semibold text-ink">{selected}</span>
            {lastTraded && (
              <>
                {" "}
                · Last Trade clicked:{" "}
                <span className="font-mono font-semibold text-accent-deep">{lastTraded}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSimulateTicks((v) => !v)}
            className={`studio-btn min-h-[38px] rounded-full border px-3.5 text-xs font-semibold ${
              simulateTicks
                ? "border-warn/45 bg-[#FFF4E2] text-[#8F5A0E]"
                : "border-line bg-panel text-ink hover:bg-raised"
            }`}
          >
            {simulateTicks ? "Stop simulated ticks" : "Simulate ticks"}
          </button>
          <button
            type="button"
            onClick={() => setForceSkeleton((v) => !v)}
            className={`studio-btn min-h-[38px] rounded-full border px-3.5 text-xs font-semibold ${
              forceSkeleton
                ? "border-accent bg-raised text-accent-deep"
                : "border-line bg-panel text-dim hover:bg-raised hover:text-ink"
            }`}
          >
            {forceSkeleton ? "Show data" : "Preview skeleton"}
          </button>
        </div>
      </div>

      {/* Full Markets Table */}
      <section aria-labelledby="full-table-heading">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="full-table-heading" className="text-lg font-bold text-ink">
            All markets ({effectiveRows.length})
          </h2>
          <span className="text-xs text-dim">
            Click a row to select · Click Trade to open ticket
          </span>
        </div>

        <MarketsTable
          rows={effectiveRows}
          selected={selected}
          onSelect={setSelected}
          onTrade={handleTrade}
          loading={forceSkeleton || liveLoading}
          variant="full"
          stickyTop={navHeight}
          toolbar={
            <>
              <div
                role="group"
                aria-label="Market status filter"
                className="inline-flex items-center gap-1 rounded-full border border-line bg-panel p-1"
              >
                {(
                  [
                    ["all", "All markets"],
                    ["live", "Live"],
                    ["paused", "Paused"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={`min-h-[34px] rounded-full px-3 text-xs font-semibold transition-colors ${
                      filter === key
                        ? "bg-raised text-accent-deep"
                        : "text-dim hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-dim">
                Mainnet Pyth marks · Coinbase 24h stats · Devnet on-chain OI
              </span>
            </>
          }
        />
      </section>

      {/* Teaser Variant (4 rows, no sort, See all markets link) */}
      <section aria-labelledby="teaser-table-heading" className="pt-4">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="teaser-table-heading" className="text-lg font-bold text-ink">
            Landing teaser variant (first 4 markets)
          </h2>
          <span className="text-xs text-dim">No sort controls · Link to /trade</span>
        </div>

        <MarketsTable
          rows={effectiveRows}
          selected={selected}
          onSelect={setSelected}
          onTrade={handleTrade}
          loading={forceSkeleton || liveLoading}
          variant="teaser"
          stickyTop={navHeight}
          seeAllHref="/trade"
        />
      </section>
    </div>
  );
}
