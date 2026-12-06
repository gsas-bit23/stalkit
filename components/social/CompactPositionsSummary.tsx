"use client";
import Link from "next/link";
import { ModeBadge } from "@/components/honesty/ModeBadge";
import { money } from "@/components/ui";
import type { Position, Prices } from "@/lib/perp";
import type { ExecutionMode } from "@/lib/private-er";
import { summarizePositions } from "./helpers";

export function CompactPositionsSummary({
  positions,
  prices,
  collateral,
  mode,
  showTradeLink = true,
}: {
  positions: Position[];
  prices: Prices;
  collateral?: number | null;
  mode?: ExecutionMode;
  showTradeLink?: boolean;
}) {
  const summary = summarizePositions(positions, prices);
  return (
    <div className="rounded-2xl border border-line/80 bg-bg/65 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold tracking-wide text-dim uppercase">Positions summary</span>
          {mode && <ModeBadge mode={mode} />}
        </div>
        {showTradeLink && (
          <Link
            href="/trade"
            className="inline-flex min-h-[44px] items-center rounded-full border border-line bg-panel px-4 text-xs font-semibold text-accent-deep transition-colors hover:border-accent/40 hover:bg-raised"
          >
            Open Trade
          </Link>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-line/60 bg-panel px-3 py-2.5">
          <dt className="text-[11px] font-semibold tracking-wide text-dim uppercase">Open</dt>
          <dd className="mt-1 font-mono text-base font-semibold text-ink">
            {summary.count}
            {summary.count > 0 && (
              <span className="ml-1.5 text-xs font-medium text-dim">
                ({summary.longCount}L / {summary.shortCount}S)
              </span>
            )}
          </dd>
        </div>
        <div className="rounded-xl border border-line/60 bg-panel px-3 py-2.5">
          <dt className="text-[11px] font-semibold tracking-wide text-dim uppercase">Margin</dt>
          <dd className="mt-1 font-mono text-base font-semibold text-ink">
            {money(summary.totalMargin)} <span className="text-xs font-normal text-dim">mUSDC</span>
          </dd>
        </div>
        <div className="rounded-xl border border-line/60 bg-panel px-3 py-2.5">
          <dt className="text-[11px] font-semibold tracking-wide text-dim uppercase">Unrealized PnL</dt>
          <dd
            className={`mt-1 font-mono text-base font-semibold ${
              summary.totalPnl == null
                ? "text-dim"
                : summary.totalPnl >= 0
                  ? "text-up"
                  : "text-down"
            }`}
          >
            {summary.totalPnl == null
              ? "—"
              : `${summary.totalPnl >= 0 ? "+" : "−"}${money(Math.abs(summary.totalPnl))}`}
          </dd>
        </div>
        <div className="rounded-xl border border-line/60 bg-panel px-3 py-2.5">
          <dt className="text-[11px] font-semibold tracking-wide text-dim uppercase">
            {collateral != null ? "Free collateral" : "Notional"}
          </dt>
          <dd className="mt-1 font-mono text-base font-semibold text-ink">
            {collateral != null ? (
              <>
                {money(collateral)} <span className="text-xs font-normal text-dim">mUSDC</span>
              </>
            ) : (
              `$${money(summary.totalNotional)}`
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}
