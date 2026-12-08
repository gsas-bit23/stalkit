/**
 * Peek, Stalkit's mascot: flat SVG with CSS loops (see the "Peek" section in app/globals.css).
 * The un-animated state of every part is the pose itself, so reduced motion shows a still pose.
 */
import type { ReactNode } from "react";

export type PeekPose = "shh" | "shield" | "lock" | "cover" | "card";

const P = "#7C5CFF", PD = "#6240EB", PL = "#B8A6FF", INK = "#19143A", LINE = "var(--color-line)";

function Body({ mouth = "o" }: { mouth?: "o" | "smile" | "none" }) {
  return (
    <>
      <ellipse cx="76" cy="184" rx="16" ry="7" fill={PD} />
      <ellipse cx="124" cy="184" rx="16" ry="7" fill={PD} />
      <path d="M100 28 C152 28 172 70 172 116 C172 162 146 182 100 182 C54 182 28 162 28 116 C28 70 48 28 100 28Z" fill={P} />
      <g className="peek-antenna">
        <path d="M100 28 C92 14 80 12 74 16" stroke={P} strokeWidth="6" fill="none" strokeLinecap="round" />
        <circle cx="72" cy="17" r="6" fill={PL} />
      </g>
      <ellipse cx="64" cy="122" rx="11" ry="6" fill="#FFB8D9" opacity=".85" />
      <ellipse cx="136" cy="122" rx="11" ry="6" fill="#FFB8D9" opacity=".85" />
      <g className="peek-eyes">
        <ellipse cx="80" cy="96" rx="14" ry="16" fill="#fff" />
        <ellipse cx="120" cy="96" rx="14" ry="16" fill="#fff" />
        <g className="peek-pupils">
          <circle cx="80" cy="98" r="7" fill={INK} />
          <circle cx="120" cy="98" r="7" fill={INK} />
          <circle cx="83" cy="95" r="2" fill="#fff" />
          <circle cx="123" cy="95" r="2" fill="#fff" />
        </g>
      </g>
      {mouth === "o" && <ellipse cx="100" cy="132" rx="7" ry="5" fill={INK} />}
      {mouth === "smile" && <path d="M92 130 Q100 138 108 130" stroke={INK} strokeWidth="4" fill="none" strokeLinecap="round" />}
    </>
  );
}

const POSES: Record<PeekPose, ReactNode> = {
  shh: (
    <>
      <g className="peek-bob"><Body /></g>
      <g className="peek-hand">
        <circle cx="102" cy="152" r="14" fill={PD} />
        <rect x="93" y="112" width="15" height="40" rx="7.5" fill={PD} />
      </g>
      <g className="peek-shh-text">
        <text x="146" y="30" fill={P} style={{ fontSize: 24, fontWeight: 700, fontFamily: "var(--font-jakarta), sans-serif" }}>shh</text>
        <path d="M150 38 l-7 6 M158 40 l-3 8" stroke={PL} strokeWidth="3" strokeLinecap="round" />
      </g>
    </>
  ),
  shield: (
    <g className="peek-bob">
      <Body mouth="smile" />
      <g className="peek-shield">
        <path d="M100 120 L132 130 V152 C132 170 118 180 100 186 C82 180 68 170 68 152 V130Z" fill="#fff" stroke={PD} strokeWidth="5" strokeLinejoin="round" />
        <path className="peek-check" d="M86 152 L96 162 L116 140" stroke="#2FBF8A" strokeWidth="6" fill="none" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      </g>
      <circle cx="66" cy="150" r="12" fill={PD} />
      <circle cx="134" cy="150" r="12" fill={PD} />
    </g>
  ),
  lock: (
    <g className="peek-bob">
      <Body mouth="none" />
      <g className="peek-padlock">
        <path d="M86 136 V128 a14 14 0 0 1 28 0 V136" stroke={INK} strokeWidth="6" fill="none" />
        <rect x="74" y="134" width="52" height="42" rx="10" fill="#fff" stroke={PD} strokeWidth="5" />
        <circle cx="100" cy="148" r="6" fill={INK} />
        <rect x="97" y="150" width="6" height="12" rx="3" fill={INK} />
        <circle cx="70" cy="156" r="12" fill={PD} />
        <circle cx="130" cy="156" r="12" fill={PD} />
      </g>
    </g>
  ),
  cover: (
    <g className="peek-bob">
      <Body mouth="smile" />
      <g className="peek-hand-l">
        <ellipse cx="78" cy="98" rx="21" ry="17" fill={PD} />
        <path d="M68 90 V104 M78 88 V106 M88 90 V104" stroke={P} strokeWidth="2.5" strokeLinecap="round" />
      </g>
      <g className="peek-hand-r">
        <ellipse cx="122" cy="98" rx="21" ry="17" fill={PD} />
        <path d="M112 90 V104 M122 88 V106 M132 90 V104" stroke={P} strokeWidth="2.5" strokeLinecap="round" />
      </g>
    </g>
  ),
  card: (
    <>
      <g className="peek-rise" transform="translate(0 6)"><Body /></g>
      <rect x="18" y="118" width="164" height="78" rx="16" fill="var(--color-panel)" stroke={LINE} strokeWidth="3" />
      <rect x="36" y="138" width="70" height="10" rx="5" fill={LINE} />
      <rect x="36" y="160" width="110" height="10" rx="5" fill="var(--color-raised)" />
      <circle cx="62" cy="120" r="11" fill={PD} />
      <circle cx="138" cy="120" r="11" fill={PD} />
    </>
  ),
};

export function Peek({ pose, className = "", label }: { pose: PeekPose; className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 200 200"
      className={`peek peek-${pose} ${className}`}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {POSES[pose]}
    </svg>
  );
}
