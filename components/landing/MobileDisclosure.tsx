"use client";

import { useState, type ReactNode } from "react";

/**
 * Collapses secondary landing sections on narrow viewports (< 640px) behind a
 * 44px toggle while keeping all content visible and uncollapsed on >= 640px.
 */
export function MobileDisclosure({
  label,
  closeLabel,
  children,
}: {
  label: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mobile-disclosure" data-open={open ? "true" : "false"}>
      <div className="mobile-disclosure-body" data-open={open ? "true" : "false"}>
        {children}
      </div>
      <button
        type="button"
        className="mobile-disclosure-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{open ? closeLabel : label}</span>
        <span className="mobile-disclosure-icon" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
    </div>
  );
}
