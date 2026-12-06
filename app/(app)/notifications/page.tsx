"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp, type Notification } from "@/components/app-state";
import { DigitBadge } from "@/components/social/DigitBadge";
import {
  groupNotificationsByDay,
  isTradingAlert,
  notificationAlertTone,
  notificationCategoryLabel,
  totalUnreadCount,
  type AlertTone,
} from "@/components/social/helpers";
import styles from "@/components/social/social.module.css";
import { ago, Button, Empty, Gate, PageHeader, Wallet } from "@/components/ui";
import { explorerTx } from "@/lib/config";

const TEXT: Record<string, string> = {
  profile_view: "just viewed your profile",
  profile_view_blocked: "tried to view your profile and was blocked",
  follow: "followed you",
  message: "sent you a message",
};

/** Read from the chain. `{w}` is the other wallet. */
const CHAIN: Record<string, (position: string) => string> = {
  position_opened: (p) => `You opened ${p}`,
  position_received: (p) => `{w} sent you ${p}`,
  position_sent: (p) => `You sent ${p} to your backup wallet {w}`,
  transfer_proposed: (p) => `{w} wants to send you ${p}. Accept it on the Trade page`,
  transfer_started: (p) => `You started sending ${p} to {w}. If this was not you, cancel it or rescue your funds now`,
  rescued: () => "Your funds were moved to your backup wallet {w}",
  rescue_received: () => "Funds from {w} were rescued to this wallet",
  liquidated: (p) => `{w} liquidated ${p} of yours`,
};

const TONE_BADGE: Record<AlertTone, string> = {
  up: "border-up/25 bg-up-bg text-up",
  down: "border-down/25 bg-down-bg text-down",
  warn: "border-warn/35 bg-[#FFF4E2] text-[#8F5A0E]",
  neutral: "border-line bg-bg text-dim",
};

const TONE_ROW: Record<AlertTone, string> = {
  up: styles.alertUp,
  down: styles.alertDown,
  warn: styles.alertWarn,
  neutral: "",
};

const TONE_FLASH: Record<AlertTone, string> = {
  up: styles.flashUp,
  down: styles.flashDown,
  warn: styles.flashWarn,
  neutral: "",
};

const TONE_DOT: Record<AlertTone, string> = {
  up: "bg-up",
  down: "bg-down",
  warn: "bg-warn",
  neutral: "bg-accent",
};

function Text({ n }: { n: Notification }) {
  const chain = CHAIN[n.kind];
  if (!chain) return <>Wallet <Wallet a={n.actor} /> {TEXT[n.kind] ?? n.kind}</>;
  const [before, after] = chain(n.payload?.symbol ? `a ${n.payload.symbol} position` : "a position").split("{w}");
  return (
    <>
      {before}
      {after !== undefined && <Wallet a={n.actor} />}
      {after}
      {n.payload?.sig && (
        <>{" "}
          <a
            className="font-semibold text-accent-deep underline underline-offset-2"
            href={explorerTx(n.payload.sig)}
            target="_blank"
            rel="noreferrer"
          >
            View
          </a>
        </>
      )}
    </>
  );
}

export default function Notifications() {
  const { inbox, get, refreshInbox } = useApp();
  const notifications = useMemo(() => inbox?.notifications ?? [], [inbox?.notifications]);
  const unreadCount = useMemo(() => totalUnreadCount(notifications), [notifications]);
  const groups = useMemo(() => groupNotificationsByDay(notifications), [notifications]);

  // Track newly arrived IDs across polls so trading alerts flash once on arrival without re-animating every tick.
  const seenRef = useRef<Set<number>>(new Set());
  const mountedRef = useRef(false);
  const [arrivedIds, setArrivedIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (!inbox) return;
    const newlyArrived: number[] = [];
    for (const n of notifications) {
      if (!seenRef.current.has(n.id)) {
        seenRef.current.add(n.id);
        if (mountedRef.current) newlyArrived.push(n.id);
      }
    }
    mountedRef.current = true;
    if (newlyArrived.length) {
      setArrivedIds((prev) => {
        const next = new Set(prev);
        for (const id of newlyArrived) next.add(id);
        return next;
      });
    }
  }, [inbox, notifications]);

  return (
    <div className={`${styles.surface} mx-auto max-w-3xl space-y-6`}>
      <PageHeader
        badge="Alerts"
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            <span>Notifications</span>
            <DigitBadge count={unreadCount} label={`${unreadCount} unread notifications`} />
          </span>
        }
        subtitle="Profile views, follows, messages, and on-chain position alerts."
        aside={
          unreadCount > 0 ? (
            <Button
              tone="plain"
              onClick={async () => {
                await get("/api/inbox", { method: "POST" });
                await refreshInbox();
              }}
            >
              Mark all read
            </Button>
          ) : undefined
        }
      />
      <Gate social why="Sign in to see who viewed your profile.">
        <section className={styles.listWell} aria-label="Notifications by day">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-4 sm:px-5">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-bold text-ink">Activity</h2>
              <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 font-mono text-xs font-medium text-dim">
                {notifications.length}
              </span>
              {unreadCount > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent-deep">
                  <span className="size-2 rounded-full bg-accent" aria-hidden="true" />
                  {unreadCount} unread
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <Button
                tone="ghost"
                onClick={async () => {
                  await get("/api/inbox", { method: "POST" });
                  await refreshInbox();
                }}
              >
                Mark all read
              </Button>
            )}
          </div>

          {inbox && !notifications.length ? (
            <div className="p-5">
              <Empty hint="Profile views, follows, messages, fills, transfers, and rescues show up here as they happen.">
                Nothing yet.
              </Empty>
            </div>
          ) : (
            <div>
              {groups.map((group) => (
                <div key={group.key}>
                  <div className={styles.stickyHeader} role="heading" aria-level={3}>
                    <span>{group.label}</span>
                    <span className="font-mono text-[11px] font-medium text-dim">
                      {group.items.length}
                    </span>
                  </div>
                  <ul>
                    {group.items.map((n) => {
                      const tone = notificationAlertTone(n.kind);
                      const trading = isTradingAlert(n.kind);
                      const shouldFlash = trading && (arrivedIds.has(n.id) || !n.read);
                      const cat = notificationCategoryLabel(n.kind);
                      return (
                        <li
                          key={n.id}
                          data-alert-tone={tone}
                          data-unread={!n.read ? "true" : "false"}
                          className={`${styles.listRow} ${styles.enterOnce} ${
                            tone !== "neutral"
                              ? TONE_ROW[tone]
                              : !n.read
                                ? styles.alertUnread
                                : ""
                          } ${shouldFlash ? TONE_FLASH[tone] : ""}`}
                        >
                          <span
                            className={`size-2.5 shrink-0 rounded-full ${
                              n.read ? "bg-line" : TONE_DOT[tone]
                            }`}
                            aria-label={n.read ? "Read" : "Unread"}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight ${TONE_BADGE[tone]}`}
                              >
                                {cat}
                              </span>
                              <span className="font-mono text-xs text-dim sm:hidden">
                                {ago(n.created_at)}
                              </span>
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-ink break-words">
                              <Text n={n} />
                            </p>
                          </div>
                          <span className="hidden shrink-0 whitespace-nowrap font-mono text-xs text-dim sm:inline">
                            {ago(n.created_at)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      </Gate>
    </div>
  );
}
