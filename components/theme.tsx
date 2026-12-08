"use client";
import { useEffect, useSyncExternalStore } from "react";
import { SYSTEM_COOKIE, THEME_COOKIE, type Theme } from "@/lib/theme";

/** The theme lives on <html data-theme>, which the server sets (lib/theme.ts resolveTheme), so the first paint is already right. */
const read = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
const subscribe = (cb: () => void) => {
  const o = new MutationObserver(cb);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => o.disconnect();
};

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => "light");
}

const DARK = "(prefers-color-scheme: dark)";
const device = (): Theme => (matchMedia(DARK).matches ? "dark" : "light");
const setCookie = (name: string, v: string | null) =>
  (document.cookie = v ? `${name}=${v}; path=/; max-age=31536000; samesite=lax` : `${name}=; path=/; max-age=0; samesite=lax`);
const hasPick = () => document.cookie.split("; ").some((c) => c.startsWith(`${THEME_COOKIE}=`));

/** The switch. Picking what the device already uses drops the pick, so the site follows the device again. */
export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  setCookie(THEME_COOKIE, t === device() ? null : t);
}

/** Without a pick, follows the device, also when it changes while the page is open. Remembers what it saw for
 *  browsers that don't send the Sec-CH-Prefers-Color-Scheme hint (Safari, Firefox). */
export function ThemeSync() {
  useEffect(() => {
    const mq = matchMedia(DARK);
    const sync = () => {
      const d = device();
      setCookie(SYSTEM_COOKIE, d);
      if (!hasPick()) document.documentElement.dataset.theme = d;
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return null;
}

/** Sun/moon switch. The icons and labels swap through CSS, so server and client HTML match. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => setTheme(read() === "dark" ? "light" : "dark")}
      className={`studio-btn studio-btn-plain inline-flex size-11 shrink-0 items-center justify-center rounded-full ${className}`}
    >
      <span className="sr-only dark:hidden">Switch to dark mode</span>
      <span className="sr-only hidden dark:inline">Switch to light mode</span>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 dark:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
      </svg>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="hidden size-5 dark:block" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </svg>
    </button>
  );
}
