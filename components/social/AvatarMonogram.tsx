"use client";
import { monogram } from "./helpers";

const TONES = [
  "bg-raised text-accent-deep ring-line",
  "bg-up-bg text-up ring-up/20",
  "bg-warn-bg text-warn-ink ring-warn/25",
  "bg-raised text-accent-ink ring-accent/25",
];

function toneIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h % TONES.length;
}

export function AvatarMonogram({
  wallet,
  name,
  size = "md",
  className = "",
}: {
  wallet: string;
  name?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dims = size === "sm" ? "size-9 text-xs" : size === "lg" ? "size-12 text-sm" : "size-10 text-xs";
  const tone = TONES[toneIndex(wallet)];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-mono font-bold ring-1 ${dims} ${tone} ${className}`}
    >
      {monogram(name, wallet)}
    </span>
  );
}
