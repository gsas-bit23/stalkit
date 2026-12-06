import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Notification } from "@/components/app-state";
import {
  dayBucketLabel,
  groupNotificationsByDay,
  isTradingAlert,
  monogram,
  notificationAlertTone,
  notificationCategoryLabel,
  partitionPeople,
  summarizePositions,
  totalUnreadCount,
  tradeVenueMode,
  unreadCountsByPeer,
} from "@/components/social/helpers";
import type { Position, Prices } from "@/lib/perp";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

describe("Phase 5 social helpers", () => {
  it("groups notifications by day with Today / Yesterday / formatted labels", () => {
    const now = new Date(2026, 11, 6, 14, 0, 0); // Dec 6, 2026 local
    const items = [
      { id: 1, created_at: new Date(2026, 11, 6, 13, 30, 0).toISOString() },
      { id: 2, created_at: new Date(2026, 11, 6, 9, 15, 0).toISOString() },
      { id: 3, created_at: new Date(2026, 11, 5, 22, 0, 0).toISOString() },
      { id: 4, created_at: new Date(2026, 11, 2, 10, 0, 0).toISOString() },
    ];
    const groups = groupNotificationsByDay(items, now);
    expect(groups).toHaveLength(3);
    expect(groups[0].label).toBe("Today");
    expect(groups[0].items.map((x) => x.id)).toEqual([1, 2]);
    expect(groups[1].label).toBe("Yesterday");
    expect(groups[1].items.map((x) => x.id)).toEqual([3]);
    expect(groups[2].label).toContain("Dec");
    expect(groups[2].items.map((x) => x.id)).toEqual([4]);
    expect(dayBucketLabel("not-a-date", now)).toBe("Earlier");
  });

  it("classifies trading alerts with up / down / warn tones and non-colour category labels", () => {
    expect(isTradingAlert("position_opened")).toBe(true);
    expect(isTradingAlert("liquidated")).toBe(true);
    expect(isTradingAlert("rescued")).toBe(true);
    expect(isTradingAlert("follow")).toBe(false);
    expect(isTradingAlert("message")).toBe(false);

    expect(notificationAlertTone("position_opened")).toBe("up");
    expect(notificationAlertTone("position_received")).toBe("up");
    expect(notificationAlertTone("liquidated")).toBe("down");
    expect(notificationAlertTone("rescued")).toBe("warn");
    expect(notificationAlertTone("transfer_started")).toBe("warn");
    expect(notificationAlertTone("profile_view_blocked")).toBe("warn");
    expect(notificationAlertTone("follow")).toBe("neutral");

    expect(notificationCategoryLabel("position_opened")).toBe("Fill");
    expect(notificationCategoryLabel("liquidated")).toBe("Liquidation");
    expect(notificationCategoryLabel("rescued")).toBe("Rescue");
    expect(notificationCategoryLabel("message")).toBe("Message");
  });

  it("counts unread messages per peer and total unread notifications", () => {
    const notifications: Notification[] = [
      { id: 1, kind: "message", actor: "Alice111", payload: null, read: false, created_at: "2026-12-06T10:00:00Z" },
      { id: 2, kind: "message", actor: "Alice111", payload: null, read: false, created_at: "2026-12-06T10:01:00Z" },
      { id: 3, kind: "message", actor: "Alice111", payload: null, read: true, created_at: "2026-12-06T09:00:00Z" },
      { id: 4, kind: "message", actor: "Bob222", payload: null, read: false, created_at: "2026-12-06T10:02:00Z" },
      { id: 5, kind: "follow", actor: "Bob222", payload: null, read: false, created_at: "2026-12-06T10:03:00Z" },
    ];
    expect(unreadCountsByPeer(notifications)).toEqual({ Alice111: 2, Bob222: 1 });
    expect(totalUnreadCount(notifications)).toBe(4);
  });

  it("computes monograms, partitions people, maps trade venues, and summarizes positions", () => {
    expect(monogram("Mateen Abbas", "7xWallet")).toBe("MA");
    expect(monogram("Solana", "7xWallet")).toBe("SO");
    expect(monogram(null, "9aBcDeFg")).toBe("9A");

    const { following, suggested } = partitionPeople([
      { wallet: "a", following: true },
      { wallet: "b", following: false },
      { wallet: "c", following: true },
    ]);
    expect(following.map((x) => x.wallet)).toEqual(["a", "c"]);
    expect(suggested.map((x) => x.wallet)).toEqual(["b"]);

    expect(tradeVenueMode({})).toBe("standard");
    expect(tradeVenueMode({ er: true })).toBe("fast");
    expect(tradeVenueMode({ er: true, private: true })).toBe("private");

    const positions: Position[] = [
      {
        address: "p1",
        owner: "o1",
        market: "m-sol",
        long: true,
        size: 10,
        entry: 150,
        margin: 300,
        openedAt: 1,
        pendingOwner: null,
        transferReadyAt: 0,
      },
      {
        address: "p2",
        owner: "o1",
        market: "m-btc",
        long: false,
        size: 0.1,
        entry: 90000,
        margin: 1000,
        openedAt: 2,
        pendingOwner: null,
        transferReadyAt: 0,
      },
    ];
    const prices: Prices = {
      "m-sol": { price: 160, conf: 0.1, publishedAt: 100 },
      "m-btc": { price: 89000, conf: 1, publishedAt: 100 },
    };
    const sum = summarizePositions(positions, prices);
    expect(sum.count).toBe(2);
    expect(sum.longCount).toBe(1);
    expect(sum.shortCount).toBe(1);
    expect(sum.totalMargin).toBe(1300);
    expect(sum.totalPnl).toBeCloseTo(200, 4); // +100 on SOL long, +100 on BTC short
  });
});

describe("Phase 5 Soft Studio social polish invariants", () => {
  it("uses sticky headers pinned to --app-nav-h, reduced-motion static tints, and safe-area composer", () => {
    const css = read("components/social/social.module.css");
    expect(css).toContain("var(--app-nav-h, 64px)");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("env(safe-area-inset-bottom");
    expect(css).toContain("@keyframes alertFlashUp");
    expect(css).toContain("@keyframes alertFlashDown");
    expect(css).toContain("@keyframes alertFlashWarn");
    expect(css).toContain("@keyframes digitSwap");
  });

  it("preserves privacy rules, exact badges, PageHeader, and no markets table on profile", () => {
    const owned = [
      "app/(app)/notifications/page.tsx",
      "app/(app)/messages/page.tsx",
      "app/(app)/people/page.tsx",
      "app/(app)/profile/page.tsx",
      "app/(app)/profile/[wallet]/page.tsx",
      "components/social/CompactPositionsSummary.tsx",
    ];
    for (const file of owned) {
      const src = read(file);
      expect(src, `${file} must never claim anonymity`).not.toMatch(/\banonymous\b|\banonymity\b/i);
    }

    const notifications = read("app/(app)/notifications/page.tsx");
    expect(notifications).toContain('message: "sent you a message"');
    expect(notifications).toContain("groupNotificationsByDay");

    const people = read("app/(app)/people/page.tsx");
    expect(people).toContain('"Following"');
    expect(people).toContain('"Suggested"');

    const profileMe = read("app/(app)/profile/page.tsx");
    const profileWallet = read("app/(app)/profile/[wallet]/page.tsx");
    expect(profileMe).not.toContain("MarketsTable");
    expect(profileWallet).not.toContain("MarketsTable");
    expect(profileWallet).toContain("ModeBadge");
    expect(profileWallet).toContain("CompactPositionsSummary");
  });
});
