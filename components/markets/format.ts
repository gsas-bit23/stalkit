import type { MarketFunding, MarketRow, SortDirection, SortKey } from "./types";

export const DASH = "—";
export const NO_FUNDING_TOOLTIP = "No funding on Stalkit devnet";

/** Format a USD price with sensible decimals per magnitude. */
export function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  if (value === 0) return "$0.00";
  const abs = Math.abs(value);
  let decimals: number;
  if (abs >= 1000) decimals = 2;
  else if (abs >= 1) decimals = 2;
  else if (abs >= 0.01) decimals = 4;
  else decimals = Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(abs))));

  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export type FormattedChange = {
  text: string;
  direction: "up" | "down" | "flat";
  chevron: string;
  ariaLabel: string;
};

/** Format 24h percent change with sign and chevron so colour is never the only signal. */
export function formatChange(value: number | null | undefined): FormattedChange {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { text: DASH, direction: "flat", chevron: "", ariaLabel: "Unavailable" };
  }
  const rounded = Math.round(value * 100) / 100;
  if (rounded > 0) {
    const abs = rounded.toFixed(2);
    return {
      text: `+${abs}%`,
      direction: "up",
      chevron: "▲",
      ariaLabel: `Up ${abs} percent`,
    };
  }
  if (rounded < 0) {
    const abs = Math.abs(rounded).toFixed(2);
    return {
      text: `−${abs}%`,
      direction: "down",
      chevron: "▼",
      ariaLabel: `Down ${abs} percent`,
    };
  }
  return { text: "0.00%", direction: "flat", chevron: "", ariaLabel: "Unchanged 0.00 percent" };
}

/** Format large USD notional/volume values compactly (e.g. $1.20M, $464.73K). */
export function formatCompactUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  if (Math.abs(value) < 0.005) return "$0"; // dust rounds to "$0", not "$0.00"
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(2)}K`;
  if (abs >= 1) return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${sign}$${abs.toFixed(2)}`;
}

export type FormattedFunding = {
  text: string;
  direction: "up" | "down" | "flat";
  note: string;
  available: boolean;
};

export function formatFunding(funding: MarketFunding | null | undefined): FormattedFunding {
  if (!funding || !Number.isFinite(funding.rate)) {
    return {
      text: DASH,
      direction: "flat",
      note: NO_FUNDING_TOOLTIP,
      available: false,
    };
  }
  const abs = Math.abs(funding.rate).toFixed(4);
  if (funding.rate > 0) {
    return {
      text: `+${abs}%`,
      direction: "up",
      note: `Longs pay shorts (${funding.intervalLabel})`,
      available: true,
    };
  }
  if (funding.rate < 0) {
    return {
      text: `−${abs}%`,
      direction: "down",
      note: `Shorts pay longs (${funding.intervalLabel})`,
      available: true,
    };
  }
  return {
    text: "0.0000%",
    direction: "flat",
    note: `Balanced (${funding.intervalLabel})`,
    available: true,
  };
}

function sortNumericValue(row: MarketRow, key: SortKey): number | null {
  switch (key) {
    case "mark":
      return row.mark;
    case "change24h":
      return row.change24h;
    case "volume24h":
      return row.volume24h;
    case "openInterest":
      return row.openInterest;
    case "funding":
      return row.funding ? row.funding.rate : null;
  }
}

/** Sort rows by a numeric column, always keeping null/unavailable values at the bottom. */
export function sortMarketRows(
  rows: MarketRow[],
  key: SortKey | null,
  direction: SortDirection,
): MarketRow[] {
  if (!key) return rows;
  const mul = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortNumericValue(a, key);
    const vb = sortNumericValue(b, key);
    const aMissing = va === null || !Number.isFinite(va);
    const bMissing = vb === null || !Number.isFinite(vb);
    if (aMissing && bMissing) return 0;
    if (aMissing) return 1;
    if (bMissing) return -1;
    if (va === vb) return a.symbol.localeCompare(b.symbol);
    return (va - vb) * mul;
  });
}

/** Collapsed table: first `n` rows, but the selected row always stays visible (it replaces the last slot). */
export function collapseRows<T extends { symbol: string }>(rows: readonly T[], n: number, selected?: string): T[] {
  if (n <= 0 || rows.length <= n) return [...rows];
  const head = rows.slice(0, n);
  if (!selected || head.some((r) => r.symbol === selected)) return head;
  const sel = rows.find((r) => r.symbol === selected);
  return sel ? [...head.slice(0, n - 1), sel] : head;
}
