"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LIVE_MARKET_COUNT } from "@/lib/market-list";
import { RollingNumber } from "./RollingNumber";

interface StatItem {
  id: string;
  value: string | null;
  label: string;
  note: string;
  accent?: boolean;
}

const BASE_STATS: StatItem[] = [
  {
    id: "markets",
    value: String(LIVE_MARKET_COUNT),
    label: "Live markets",
    note: "Each with its own pool",
    accent: true,
  },
  {
    id: "latency",
    value: "~200ms",
    label: "Fast trade",
    note: "Private ~130ms · ~10 ms block · ~1.3s on Solana",
  },
  {
    id: "leverage",
    value: "10x",
    label: "Max leverage",
    note: "SOL, BTC, ETH · others 3x–5x",
  },
  {
    id: "fee",
    value: "0.1%",
    label: "Open / close fee",
    note: "On open and close",
  },
  {
    id: "guard",
    value: "60s",
    label: "Max price age",
    note: "Checked on-chain",
  },
  {
    id: "privacy",
    value: "4",
    label: "Profile settings",
    note: "Who can see your profile",
    accent: true,
  },
];

const REFRESH_INTERVAL_MS = 30_000;

export function StatsStrip() {
  const sectionRef = useRef<HTMLElement>(null);
  const [stats, setStats] = useState<StatItem[]>(BASE_STATS);
  const [hasEntered, setHasEntered] = useState(false);
  const [isVisible, setIsVisible] = useState(false);

  // Refresh hook: preserves verified parameters and re-rolls cleanly if values ever update.
  // Never invents figures; missing values fall back to "—" inside RollingNumber.
  const refreshStats = useCallback(() => {
    setStats((prev) => prev.map((item) => ({ ...item })));
  }, []);

  // Track viewport visibility via IntersectionObserver
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasEntered(true);
      setIsVisible(true);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        setIsVisible(visible);
        if (visible) {
          setHasEntered(true);
        }
      },
      { threshold: 0.2 }
    );

    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Refresh every ~30s while visible and tab is active
  useEffect(() => {
    if (!isVisible) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer || document.hidden) return;
      timer = setInterval(refreshStats, REFRESH_INTERVAL_MS);
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isVisible, refreshStats]);

  return (
    <section
      ref={sectionRef}
      className="stats-strip"
      aria-label="Exchange parameters"
    >
      <div className="container">
        <div className="stats-grid">
          {stats.map((item) => (
            <div key={item.id} className="stat-cell">
              <RollingNumber
                value={item.value}
                active={hasEntered}
                className={item.accent ? "stat-value stat-value--accent" : "stat-value"}
              />
              <span className="stat-label">{item.label}</span>
              <span className="stat-note">{item.note}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
