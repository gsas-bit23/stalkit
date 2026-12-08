"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { APP_NAME, REPO_URL, explorerTx } from "@/lib/config";
import { erExplorerTx } from "@/lib/er";
import { useApp, type Protected } from "./app-state";
import { Button, ConnectButton, Net, short } from "./ui";
import { LogoMark } from "@/components/art/LogoMark";
import { ThemeToggle } from "@/components/theme";

export const underThreat = (t: Protected) => t.positions.some((p) => p.pendingOwner) || t.withdrawReadyAt > 0 || t.backupReadyAt > 0;

const NAV_H_EVENT = "app-nav-h";
const readNavH = () => {
  if (typeof document === "undefined") return undefined;
  const v = parseFloat(document.documentElement.style.getPropertyValue("--app-nav-h"));
  return v > 0 ? v : undefined;
};

/** The visible height of the stuck app header (what `--app-nav-h` holds), for sticky table headers. */
export function useAppNavHeight(): number | undefined {
  const [h, setH] = useState<number | undefined>(undefined);
  useEffect(() => {
    setH(readNavH());
    const on = (e: Event) => setH((e as CustomEvent<number>).detail);
    window.addEventListener(NAV_H_EVENT, on);
    return () => window.removeEventListener(NAV_H_EVENT, on);
  }, []);
  return h;
}

/** Below `lg` (< 1024px) the header sticks with a negative `top`, so the badges strip (first row) scrolls away and
 *  only the brand bar + nav stay pinned. Publishes the pinned height as `--app-nav-h` (+ an event for `useAppNavHeight`). */
function useStickyHeader(headerRef: RefObject<HTMLElement | null>, brandRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const mq = window.matchMedia("(max-width: 1023.98px)");
    let last = -1;
    const update = () => {
      const box = el.getBoundingClientRect(), brand = brandRef.current?.getBoundingClientRect();
      // Pinned part starts 4px above the brand bar; everything above it (the badges strip) scrolls away.
      const offset = mq.matches && brand ? Math.max(0, Math.round(brand.top - box.top - 4)) : 0;
      el.style.top = offset ? `-${offset}px` : "";
      const pinned = Math.round(box.height) - offset;
      if (pinned <= 0 || pinned === last) return;
      last = pinned;
      root.style.setProperty("--app-nav-h", `${pinned}px`);
      window.dispatchEvent(new CustomEvent(NAV_H_EVENT, { detail: pinned }));
    };
    update();
    mq.addEventListener("change", update);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    ro?.observe(el);
    return () => { mq.removeEventListener("change", update); ro?.disconnect(); };
  }, [headerRef, brandRef]);
}

/** Horizontally scrollable pill nav: keeps the active tab centred on route change and fades the edge that has more. */
function useNavStrip(path: string) {
  const ref = useRef<HTMLElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const n = ref.current;
    if (!n) return;
    const left = n.scrollLeft > 2, right = n.scrollLeft + n.clientWidth < n.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const n = ref.current;
    const active = n?.querySelector<HTMLElement>('[aria-current="page"]');
    if (n && active && n.scrollWidth > n.clientWidth) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      n.scrollTo({ left: active.offsetLeft - (n.clientWidth - active.offsetWidth) / 2, behavior: reduce ? "auto" : "smooth" });
    }
    measure();
  }, [path, measure]);
  useEffect(() => {
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  // Fully clear under the ‹ / › chip (0–34px), then fade tabs in, so text never runs under the chip.
  const clear = 34, fade = 70;
  const l = edges.left ? [clear, fade] : [0, 0], r = edges.right ? [clear, fade] : [0, 0];
  const mask = edges.left || edges.right
    ? `linear-gradient(to right, transparent ${l[0]}px, #000 ${l[1]}px, #000 calc(100% - ${r[1]}px), transparent calc(100% - ${r[0]}px))`
    : undefined;
  return { ref, onScroll: measure, style: mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined, edges };
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const headerRef = useRef<HTMLElement | null>(null);
  const brandRef = useRef<HTMLAnchorElement | null>(null);
  useStickyHeader(headerRef, brandRef);
  const strip = useNavStrip(path);
  const { me, inbox, incoming, guarded, toast, setToast, deployed, erDelegated, erVenue, fastMode, lastLatencyMs } = useApp();
  const { disconnect, wallet } = useWallet();
  const unread = inbox?.notifications.filter((n) => !n.read).length ?? 0;
  const threats = guarded.filter(underThreat);
  const nav: [string, string, number?][] = [
    ["/trade", "Trade", incoming.length],
    ["/people", "People"],
    ["/messages", "Messages"],
    ["/notifications", "Notifications", unread],
    ["/security", "Security", threats.length],
    ["/private", "Private"],
    ["/profile", "Profile"],
    ["/docs", "Docs"],
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header ref={headerRef} data-app-nav className="sticky top-0 z-30 border-b border-line/80 bg-panel/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center xl:flex-nowrap gap-x-4 gap-y-2 px-4 py-2 sm:gap-y-2.5 sm:px-5 sm:py-3 lg:gap-x-3 xl:gap-x-2">
          <Link ref={brandRef} href="/" aria-label={`${APP_NAME} home`} className="group flex min-h-[44px] shrink-0 items-center gap-2.5 pr-1">
            <LogoMark className="size-8 transition-transform duration-200 group-hover:scale-105" />
            <span className="font-[family-name:var(--font-display)] text-lg font-bold tracking-tight text-ink">
              {APP_NAME}
            </span>
          </Link>

          <span data-app-badges className="order-first flex w-full flex-wrap items-center gap-1.5 pt-0.5 lg:order-none lg:w-auto lg:pt-0 xl:shrink-0">
            <Net on="devnet" />
            <Net on="mainnet" />
            {erDelegated && fastMode ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-up/25 bg-up-bg px-2.5 py-0.5 text-xs font-semibold text-up">
                <span className="size-1.5 rounded-full bg-up" />
                {erVenue === "private" ? "MagicBlock · Private" : "MagicBlock · Fast"}{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-line bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">
                Solana · Standard{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            )}
          </span>

          <div className="order-1 ml-auto flex shrink-0 items-center gap-2 lg:order-last">
            <ThemeToggle className="lg:size-9" />
            {wallet?.adapter.name.startsWith("Devnet burner") && (
              <span className="hidden rounded-full bg-warn-bg px-2.5 py-1 text-xs font-medium text-warn-ink sm:inline-block">
                {wallet.adapter.name}
              </span>
            )}
            {me ? (
              <Button title="Disconnect wallet" aria-label={`Disconnect wallet ${short(me)}`} onClick={disconnect} className="gap-1.5 font-mono text-xs sm:text-sm">
                {short(me)}
                <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 text-dim" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" />
                </svg>
              </Button>
            ) : (
              <ConnectButton>Connect<span className="lg:hidden"> wallet</span></ConnectButton>
            )}
          </div>

          <div className="relative order-2 w-full rounded-full border border-line/80 bg-bg/90 lg:order-none lg:w-auto xl:min-w-0">
            <nav
              ref={strip.ref}
              onScroll={strip.onScroll}
              style={strip.style}
              data-fade-left={strip.edges.left || undefined}
              data-fade-right={strip.edges.right || undefined}
              aria-label="Primary"
              className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto lg:gap-0.5 overscroll-x-contain scroll-px-4 rounded-full p-1 lg:w-auto xl:w-full"
            >
              {nav.map(([href, label, n]) => {
                const active = path.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3 text-sm font-medium whitespace-nowrap transition-all sm:px-3.5 lg:min-h-[40px] lg:px-2.5 lg:text-[13px] ${
                      active
                        ? "studio-pill-active font-semibold text-ink"
                        : "text-dim hover:text-ink"
                    }`}
                  >
                    {label}
                    {!!n && (
                      <span className="ml-1.5 inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent-deep px-1.5 py-0.5 text-[11px] font-bold text-white dark:text-bg">
                        {n}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
            {strip.edges.left && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-full border border-line/80 bg-panel/95 text-sm font-semibold text-accent-deep shadow-xs md:hidden"
              >
                ‹
              </span>
            )}
            {strip.edges.right && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-full border border-line/80 bg-panel/95 text-sm font-semibold text-accent-deep shadow-xs md:hidden"
              >
                ›
              </span>
            )}
          </div>
        </div>
      </header>

      {threats.length > 0 && path !== "/security" && (
        <Link
          href="/security"
          className="flex min-h-[44px] items-center justify-center gap-2 border-b border-warn/40 bg-warn-bg px-4 py-2.5 text-center text-sm font-semibold text-warn-ink transition-colors hover:brightness-95"
        >
          <span className="size-2 shrink-0 rounded-full bg-warn" />
          <span>Funds are being moved out of {short(threats[0].wallet)}, a wallet you protect. Review now</span>
        </Link>
      )}

      {!deployed && (
        <p className="border-b border-line bg-raised/85 px-4 py-2 text-center text-sm text-dim">
          The trading program is not live on devnet yet. Prices and social features work.
        </p>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-5 sm:py-7">
        {children}
      </main>

      <footer className="mt-8 border-t border-line/80 bg-panel/65">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-4 text-xs text-dim sm:px-5">
          <p>Devnet test money only. Private mode hides positions, not wallets.</p>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4">
            <Link className="inline-flex min-h-[44px] items-center font-medium text-accent-deep hover:underline lg:min-h-[32px]" href="/docs">Docs</Link>
            <Link className="inline-flex min-h-[44px] items-center font-medium text-accent-deep hover:underline lg:min-h-[32px]" href="/docs#privacy">How privacy works</Link>
            <a className="inline-flex min-h-[44px] items-center font-medium text-accent-deep hover:underline lg:min-h-[32px]" href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
          </nav>
        </div>
      </footer>

      {toast && (
        <div
          role="status"
          className="studio-card animate-toast-in fixed right-4 bottom-4 left-4 z-50 flex items-center gap-3 !rounded-2xl px-4 py-3 text-sm sm:left-auto sm:max-w-sm"
        >
          <span
            className={`size-2.5 shrink-0 rounded-full ${
              toast.kind === "ok"
                ? "bg-up"
                : toast.kind === "error"
                  ? "bg-down"
                  : "animate-pulse bg-accent"
            }`}
          />
          <span className="flex-1 text-ink">{toast.text}</span>
          {toast.sig && (
            <a
              className="font-semibold text-accent-deep underline underline-offset-2"
              target="_blank"
              rel="noreferrer"
              href={toast.er ? erExplorerTx(toast.sig) : explorerTx(toast.sig)}
            >
              View
            </a>
          )}
          <button
            aria-label="Dismiss"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-dim transition-colors hover:bg-raised hover:text-ink"
            onClick={() => setToast(null)}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
