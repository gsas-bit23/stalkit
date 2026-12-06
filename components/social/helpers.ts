import type { Notification } from "@/components/app-state";
import { pnl, type Position, type Prices } from "@/lib/perp";
import type { ExecutionMode } from "@/lib/private-er";

export type AlertTone = "neutral" | "up" | "down" | "warn";

const TRADING_ALERT_KINDS = new Set([
  "position_opened",
  "position_received",
  "position_sent",
  "transfer_proposed",
  "transfer_started",
  "rescued",
  "rescue_received",
  "liquidated",
]);

export function isTradingAlert(kind: string): boolean {
  return TRADING_ALERT_KINDS.has(kind);
}

export function notificationAlertTone(kind: string): AlertTone {
  switch (kind) {
    case "position_opened":
    case "position_received":
      return "up";
    case "liquidated":
      return "down";
    case "transfer_started":
    case "transfer_proposed":
    case "rescued":
    case "rescue_received":
    case "profile_view_blocked":
      return "warn";
    default:
      return "neutral";
  }
}

export function notificationCategoryLabel(kind: string): string {
  switch (kind) {
    case "position_opened":
      return "Fill";
    case "position_received":
    case "position_sent":
    case "transfer_proposed":
    case "transfer_started":
      return "Transfer";
    case "liquidated":
      return "Liquidation";
    case "rescued":
    case "rescue_received":
      return "Rescue";
    case "profile_view_blocked":
      return "Blocked";
    case "profile_view":
      return "View";
    case "follow":
      return "Follow";
    case "message":
      return "Message";
    default:
      return "Alert";
  }
}

function localDayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function dayBucketKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function dayBucketLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const today = localDayStart(now);
  const target = localDayStart(d);
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export type DayGroup<T> = {
  key: string;
  label: string;
  items: T[];
};

export function groupNotificationsByDay<T extends { created_at: string }>(
  items: readonly T[],
  now: Date = new Date(),
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  const byKey = new Map<string, DayGroup<T>>();
  for (const item of items) {
    const key = dayBucketKey(item.created_at);
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: dayBucketLabel(item.created_at, now), items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

/** Counts unread `message` notifications grouped by sender wallet (`actor`). */
export function unreadCountsByPeer(notifications: readonly Notification[] | undefined): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!notifications) return counts;
  for (const n of notifications) {
    if (!n.read && n.kind === "message" && n.actor) {
      counts[n.actor] = (counts[n.actor] ?? 0) + 1;
    }
  }
  return counts;
}

export function totalUnreadCount(notifications: readonly Notification[] | undefined): number {
  if (!notifications) return 0;
  let n = 0;
  for (const item of notifications) {
    if (!item.read) n += 1;
  }
  return n;
}

export function monogram(displayName: string | null | undefined, wallet: string): string {
  const clean = (displayName ?? "").trim();
  if (clean.length >= 2) {
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }
  if (clean.length === 1) return clean.toUpperCase();
  return wallet.slice(0, 2).toUpperCase();
}

export function partitionPeople<T extends { following: boolean }>(
  people: readonly T[],
): { following: T[]; suggested: T[] } {
  const following: T[] = [];
  const suggested: T[] = [];
  for (const p of people) {
    if (p.following) following.push(p);
    else suggested.push(p);
  }
  return { following, suggested };
}

export function tradeVenueMode(item: { er?: boolean; private?: boolean }): ExecutionMode {
  if (item.private) return "private";
  if (item.er) return "fast";
  return "standard";
}

export type PositionsSummary = {
  count: number;
  longCount: number;
  shortCount: number;
  totalMargin: number;
  totalNotional: number;
  totalPnl: number | null;
};

export function summarizePositions(positions: readonly Position[], prices: Prices): PositionsSummary {
  let longCount = 0;
  let shortCount = 0;
  let totalMargin = 0;
  let totalNotional = 0;
  let pnlAcc = 0;
  let pricedCount = 0;

  for (const p of positions) {
    if (p.long) longCount += 1;
    else shortCount += 1;
    totalMargin += p.margin;
    const mark = prices[p.market]?.price;
    const refPrice = mark ?? p.entry;
    totalNotional += p.size * refPrice;
    if (mark != null) {
      pnlAcc += pnl(p, mark);
      pricedCount += 1;
    }
  }

  return {
    count: positions.length,
    longCount,
    shortCount,
    totalMargin,
    totalNotional,
    totalPnl: positions.length > 0 && pricedCount > 0 ? pnlAcc : null,
  };
}
