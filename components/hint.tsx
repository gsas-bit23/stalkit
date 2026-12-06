"use client";
/** One small "?" help popover for jargon, used across the app.
 *  - Tap / click / Enter / Space toggles it; hovering opens it on mouse devices; Escape or clicking outside closes it.
 *  - The button is a 44px hit area (tap-target rule below 1024px) drawn as a 20px circle, with negative margins so
 *    it never pushes the surrounding row taller.
 *  - `doc` links the popover to the right /docs anchor (usually a glossary term). */
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export function Hint({ label, children, doc, className = "" }: { label: string; children: ReactNode; doc?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement | null>(null);
  const hover = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onDown); };
  }, [open]);

  return (
    <span
      ref={wrap}
      className={`relative inline-flex align-middle ${className}`}
      onPointerEnter={(e) => { if (e.pointerType !== "mouse") return; hover.current = true; setOpen(true); }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse" && hover.current) { hover.current = false; setOpen(false); } }}
      onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) setOpen(false); }}
    >
      <button
        type="button"
        aria-label={`What is ${label}?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { if (hover.current) { hover.current = false; return; } setOpen((o) => !o); }}
        className="-my-3 -mx-2.5 inline-flex size-11 items-center justify-center rounded-full text-dim transition-colors hover:text-accent-deep focus-visible:outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-accent/50"
      >
        <span aria-hidden="true" className="inline-flex size-[18px] items-center justify-center rounded-full border border-line bg-panel font-sans text-[11px] font-bold leading-none">?</span>
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute top-full left-1/2 z-40 mt-1 w-64 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl border border-line bg-panel p-3 text-left font-sans text-xs leading-relaxed font-normal text-ink normal-case shadow-[0_12px_30px_-12px_rgba(45,31,112,0.35)]"
        >
          <span className="block font-semibold">{label}</span>
          <span className="mt-1 block text-dim">{children}</span>
          {doc && (
            <Link href={`/docs#${doc}`} className="mt-1.5 inline-flex min-h-[32px] items-center font-semibold text-accent-deep hover:underline">
              Learn more in Docs →
            </Link>
          )}
        </span>
      )}
    </span>
  );
}

/** A short "Learn more" link to a /docs anchor, for places where a paragraph used to be. */
export function DocLink({ to, children = "Learn more", className = "" }: { to: string; children?: ReactNode; className?: string }) {
  return (
    <Link href={`/docs#${to}`} className={`inline-flex min-h-[44px] items-center text-xs font-semibold text-accent-deep hover:underline lg:min-h-[28px] ${className}`}>
      {children} →
    </Link>
  );
}
