"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { APP_NAME } from "@/lib/config";

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#how", label: "How it works" },
  { href: "#trade", label: "Trade" },
  { href: "#profiles", label: "Profiles" },
  { href: "#faq", label: "FAQ" },
];

export function LandingNav() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <header className="site-nav">
        <div className="container nav-inner">
          <a href="#top" className="brand" aria-label={`${APP_NAME} home`}>
            <span className="brand-mark">
              <img
                src="/art/holo-coin-256.webp"
                alt={`${APP_NAME} emblem`}
                width={34}
                height={34}
              />
            </span>
            <span>{APP_NAME.toUpperCase()}</span>
            <span className="brand-tag">Devnet</span>
          </a>

          <nav aria-label="Primary">
            <ul className="nav-links">
              {NAV_LINKS.map((item) => (
                <li key={item.href}>
                  <a href={item.href}>{item.label}</a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="nav-actions">
            <Link href="/trade" className="btn btn--ghost btn--sm">
              Connect wallet
            </Link>
            <Link href="/trade" className="btn btn--primary btn--sm">
              Launch app
            </Link>
            <button
              type="button"
              className="nav-toggle"
              aria-label={open ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={open}
              aria-controls="holo-mobile-drawer"
              onClick={() => setOpen((prev) => !prev)}
            >
              {open ? (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="5" x2="19" y2="19" />
                  <line x1="19" y1="5" x2="5" y2="19" />
                </svg>
              ) : (
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <line x1="3" y1="7" x2="21" y2="7" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="17" x2="21" y2="17" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      {open && (
        <div
          id="holo-mobile-drawer"
          className="mobile-drawer"
          role="navigation"
          aria-label="Mobile navigation"
        >
          <ul>
            {NAV_LINKS.map((item) => (
              <li key={item.href}>
                <a href={item.href} onClick={() => setOpen(false)}>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="drawer-actions">
            <Link
              href="/trade"
              className="btn btn--ghost btn--sm"
              onClick={() => setOpen(false)}
            >
              Connect wallet
            </Link>
            <Link
              href="/trade"
              className="btn btn--primary btn--sm"
              onClick={() => setOpen(false)}
            >
              Launch app
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
