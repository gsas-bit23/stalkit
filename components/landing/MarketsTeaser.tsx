"use client";
/** Read-only landing teaser: the first four live markets, no wallet needed. Trade / "See all" go to /trade. */
import { useRouter } from "next/navigation";
import { MarketsTable, useMarketRows } from "@/components/markets";

export function MarketsTeaser() {
  const router = useRouter();
  const { rows, loading } = useMarketRows();
  const live = rows.filter((r) => r.status !== "paused");
  return (
    <MarketsTable
      variant="teaser"
      surface="dark"
      rows={live.map((r) => ({ ...r, status: "live", statusNote: undefined }))}
      loading={loading}
      onTrade={(symbol) => router.push(`/trade?market=${encodeURIComponent(symbol)}`)}
      onSelect={(symbol) => router.push(`/trade?market=${encodeURIComponent(symbol)}`)}
      seeAllHref="/trade"
      caption="Stalkit live perpetual markets (preview)"
    />
  );
}
