"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./DecryptText.module.css";

const GLYPHS = "0123456789ABCDEF#%*+=?/<>";

type Phase = "locked" | "decrypting" | "unlocked";

export interface DecryptTextProps {
  /** Final readable string (always present in the accessibility tree). */
  text: string;
  /** Small status caption while locked. */
  lockedCaption?: string;
  /** Small status caption while scrambling. */
  decryptingCaption?: string;
  /** Small status caption once resolved. */
  unlockedCaption?: string;
  /** Scramble duration in milliseconds (default ~900 ms). */
  durationMs?: number;
  /** Automatically decrypt when entering the viewport (default true). */
  triggerOnView?: boolean;
  /** Optional className applied to the outer interactive button. */
  className?: string;
  /** Optional className applied to the rendered text line. */
  textClassName?: string;
}

function buildMasked(text: string): string {
  return Array.from(text)
    .map((ch) => (ch === " " ? " " : "•"))
    .join("");
}

/**
 * Reusable [ ENCRYPTED ] → scramble → [ DECRYPTED FOR YOU ] text reveal.
 * Dependency-free, CSS-module scoped, accessible (final text always in AT),
 * and honors prefers-reduced-motion by showing final text immediately.
 */
export function DecryptText({
  text,
  lockedCaption = "[ ENCRYPTED ]",
  decryptingCaption = "[ DECRYPTING… ]",
  unlockedCaption = "[ DECRYPTED FOR YOU ]",
  durationMs = 900,
  triggerOnView = true,
  className = "",
  textClassName = "",
}: DecryptTextProps) {
  const rootRef = useRef<HTMLButtonElement>(null);
  const rafRef = useRef<number>(0);
  const delayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoTriggeredRef = useRef(false);

  const masked = useMemo(() => buildMasked(text), [text]);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [phase, setPhase] = useState<Phase>("locked");
  const [rendered, setRendered] = useState<string>(masked);

  // Sync reduced-motion preference on mount & change
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = (isReduced: boolean) => {
      setReducedMotion(isReduced);
      if (isReduced) {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        if (delayRef.current) clearTimeout(delayRef.current);
        setPhase("unlocked");
        setRendered(text);
      }
    };

    apply(mq.matches);
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [text]);

  // Reset rendered string if `text` prop changes
  useEffect(() => {
    if (reducedMotion || phase === "unlocked") {
      setRendered(text);
    } else if (phase === "locked") {
      setRendered(masked);
    }
  }, [text, masked, reducedMotion, phase]);

  const runDecrypt = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (delayRef.current) clearTimeout(delayRef.current);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPhase("unlocked");
      setRendered(text);
      return;
    }

    setPhase("decrypting");
    const chars = Array.from(text);
    const start = performance.now();
    let lastGlyphTick = 0;

    const step = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const resolvedCount = Math.floor(progress * chars.length);

      if (progress >= 1) {
        setRendered(text);
        setPhase("unlocked");
        rafRef.current = 0;
        return;
      }

      if (now - lastGlyphTick >= 36) {
        lastGlyphTick = now;
        const next = chars
          .map((ch, idx) => {
            if (idx < resolvedCount) return ch;
            if (ch === " ") return " ";
            const glyphIdx = Math.floor(Math.random() * GLYPHS.length);
            return GLYPHS[glyphIdx];
          })
          .join("");
        setRendered(next);
      }

      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  }, [text, durationMs]);

  // Trigger automatically on viewport entry
  useEffect(() => {
    if (!triggerOnView || reducedMotion) return;
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setPhase("unlocked");
      setRendered(text);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !hasAutoTriggeredRef.current) {
          hasAutoTriggeredRef.current = true;
          delayRef.current = setTimeout(() => {
            runDecrypt();
          }, 180);
          io.disconnect();
        }
      },
      { threshold: 0.35 }
    );

    io.observe(el);
    return () => {
      io.disconnect();
      if (delayRef.current) clearTimeout(delayRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [triggerOnView, reducedMotion, runDecrypt, text]);

  const caption =
    phase === "unlocked"
      ? unlockedCaption
      : phase === "decrypting"
        ? decryptingCaption
        : lockedCaption;

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={runDecrypt}
      className={`${styles.root} ${className}`.trim()}
      data-decrypt-phase={phase}
      aria-label={`${text}. Activate to replay decrypt preview.`}
    >
      <span
        className={`${styles.caption} ${
          phase === "unlocked" ? styles.captionUnlocked : ""
        }`.trim()}
        aria-hidden="true"
      >
        <span className={styles.dot} />
        {caption}
      </span>

      {/* Final string always exposed in the accessibility tree */}
      <span className={styles.srOnly}>{text}</span>

      {/* Visual glyphs hidden from assistive technology */}
      <span
        className={`${styles.text} ${
          phase === "locked" ? styles.textLocked : ""
        } ${textClassName}`.trim()}
        aria-hidden="true"
      >
        {rendered}
      </span>
    </button>
  );
}
