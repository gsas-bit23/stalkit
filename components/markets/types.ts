import type { ReactNode } from "react";

export type MarketStatus = "live" | "paused" | "standard-only" | "rollup-only";

export type MarketFunding = {
  /** Funding rate expressed as a percentage per interval (e.g. 0.0013 = +0.0013%). */
  rate: number;
  /** Human-readable funding interval label (e.g. "1h", "8h"). */
  intervalLabel: string;
};

export type MarketRow = {
  symbol: string;
  name: string;
  icon?: string;
  mark: number | null;
  /** 24h percentage change (e.g. 2.93 means +2.93%). */
  change24h: number | null;
  /** 24h trading volume in USD. */
  volume24h: number | null;
  /** Total open interest in USD. */
  openInterest: number | null;
  funding?: MarketFunding | null;
  status?: MarketStatus;
  statusNote?: string;
};

export type SortKey = "mark" | "change24h" | "volume24h" | "openInterest" | "funding";
export type SortDirection = "asc" | "desc";

export type MarketsTableProps = {
  rows: MarketRow[];
  onTrade: (symbol: string) => void;
  selected?: string;
  onSelect?: (symbol: string) => void;
  loading?: boolean;
  variant?: "full" | "teaser";
  /** Sticky header offset in px. Defaults to CSS var --app-nav-h (fallback 64). */
  stickyTop?: number;
  /** Slot above the table (e.g. Private/Fast/Standard mode filter chips). */
  toolbar?: ReactNode;
  /** Alias slot above the table. */
  children?: ReactNode;
  /** Optional custom "See all markets" link/node rendered below the teaser variant. */
  seeAllSlot?: ReactNode;
  /** Default href for the teaser "See all markets" link when seeAllSlot is omitted. */
  seeAllHref?: string;
  className?: string;
  caption?: string;
  /** Full variant: show only this many rows (selected row always kept) behind a "Show all markets" toggle. */
  collapsedRows?: number;
  /** Surface theme: "light" (default Soft Studio) or "dark" (native dark landing teaser). */
  surface?: "light" | "dark";
};
