"use client";

import { useEffect, useRef } from "react";

interface StatItem {
  prefix?: string;
  target: string;
  suffix?: string;
  label: string;
  note: string;
  accent?: boolean;
}

const STATS: StatItem[] = [
  {
    target: "11",
    label: "Live markets",
    note: "Own Pyth feed & isolated pool each",
    accent: true,
  },
  {
    prefix: "~",
    target: "1.3",
    suffix: "s",
    label: "Median trade",
    note: "Measured, 5 devnet trades (0.85–1.4s)",
  },
  {
    target: "10",
    suffix: "x",
    label: "Max leverage",
    note: "SOL/BTC/ETH 10x, others 3x–5x",
  },
  {
    target: "0.1",
    suffix: "%",
    label: "Open / close fee",
    note: "Isolated margin, 5% maint. margin",
  },
  {
    target: "75",
    suffix: "s",
    label: "On-chain guard",
    note: "Mainnet Pyth price age shown in sec",
  },
  {
    target: "4",
    label: "Privacy levels",
    note: "App-enforced profile visibility tiers",
    accent: true,
  },
];

export function StatsStrip() {
  const sectionRef = useRef<HTMLElement>(null);
  const valueRefs = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let triggered = false;
    const rafIds: number[] = [];

    const animateValue = (node: HTMLSpanElement, item: StatItem) => {
      const num = parseFloat(item.target);
      if (Number.isNaN(num)) return;
      const decimals = item.target.includes(".") ? item.target.split(".")[1].length : 0;
      const prefix = item.prefix ?? "";
      const suffix = item.suffix ?? "";
      const duration = 850;
      const start = performance.now();

      const step = (now: number) => {
        const p = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        const val = (num * eased).toFixed(decimals);
        node.textContent = `${prefix}${val}${suffix}`;
        if (p < 1) {
          rafIds.push(requestAnimationFrame(step));
        } else {
          node.textContent = `${prefix}${item.target}${suffix}`;
        }
      };
      rafIds.push(requestAnimationFrame(step));
    };

    const io = new IntersectionObserver(
      (entries) => {
        if (!triggered && entries[0]?.isIntersecting) {
          triggered = true;
          STATS.forEach((item, idx) => {
            const node = valueRefs.current[idx];
            if (node) animateValue(node, item);
          });
          io.disconnect();
        }
      },
      { threshold: 0.25 }
    );

    io.observe(el);
    return () => {
      io.disconnect();
      rafIds.forEach((id) => cancelAnimationFrame(id));
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      className="stats-strip"
      aria-label="Exchange parameters"
    >
      <div className="container">
        <div className="stats-grid">
          {STATS.map((item, idx) => (
            <div key={item.label} className="stat-cell">
              <span
                ref={(node) => {
                  valueRefs.current[idx] = node;
                }}
                className={item.accent ? "stat-value holo-text" : "stat-value"}
              >
                {item.prefix ?? ""}
                {item.target}
                {item.suffix ?? ""}
              </span>
              <span className="stat-label">{item.label}</span>
              <span className="stat-note">{item.note}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
