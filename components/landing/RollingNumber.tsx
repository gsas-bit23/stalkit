"use client";

import { useEffect, useMemo, useState } from "react";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

export interface RollingNumberProps {
  /** Formatted string to display, e.g. "~1.3s", "11", "0.1%". Null/undefined/empty renders "—". */
  value: string | null | undefined;
  /** Whether the reel has entered view and should settle on its target digits. */
  active: boolean;
  /** Optional className applied to the outer container. */
  className?: string;
}

/**
 * Per-digit vertical slot-reel number display (CSS transform, tabular-nums, DM Mono).
 * Respects prefers-reduced-motion by snapping directly to the target digits.
 * Always exposes the full readable string to assistive technology.
 */
export function RollingNumber({ value, active, className = "" }: RollingNumberProps) {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const displayValue = useMemo(() => {
    if (value === null || value === undefined || value.trim() === "") {
      return "—";
    }
    return value;
  }, [value]);

  const chars = useMemo(() => Array.from(displayValue), [displayValue]);

  let digitCounter = 0;

  return (
    <span
      className={`rolling-number ${className}`.trim()}
      aria-label={displayValue}
    >
      <span className="rolling-sr">{displayValue}</span>
      <span className="rolling-visual" aria-hidden="true">
        {chars.map((ch, idx) => {
          if (ch >= "0" && ch <= "9") {
            const target = Number(ch);
            const restIndex = (target + 5) % 10;
            const currentIndex = reducedMotion || active ? target : restIndex;
            const delayMs = reducedMotion ? 0 : digitCounter * 55;
            digitCounter += 1;

            return (
              <span key={`d-${idx}`} className="reel-col">
                <span
                  className="reel-strip"
                  style={{
                    transform: `translate3d(0, -${currentIndex * 10}%, 0)`,
                    transitionDelay: `${delayMs}ms`,
                  }}
                >
                  {DIGITS.map((d) => (
                    <span key={d} className="reel-cell">
                      {d}
                    </span>
                  ))}
                </span>
              </span>
            );
          }

          return (
            <span key={`s-${idx}`} className="reel-static">
              {ch}
            </span>
          );
        })}
      </span>
    </span>
  );
}
