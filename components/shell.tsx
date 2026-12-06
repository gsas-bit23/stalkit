"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { APP_NAME, REPO_URL, explorerTx } from "@/lib/config";
import { erExplorerTx } from "@/lib/er";
import { useApp, type Protected } from "./app-state";
import { Button, ConnectButton, Net, short } from "./ui";

export const underThreat = (t: Protected) => t.positions.some((p) => p.pendingOwner) || t.withdrawReadyAt > 0 || t.backupReadyAt > 0;

/** Measures the sticky app header and publishes it as `--app-nav-h` (used by sticky table headers). */
export function useAppNavHeight(): number | undefined {
  const [h, setH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("header[data-app-nav]");
    if (!header) return;
    const update = () => {
      const v = Math.round(header.getBoundingClientRect().height);
      if (v > 0) setH(v);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);
  return h;
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const headerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty("--app-nav-h", `${Math.round(el.getBoundingClientRect().height)}px`);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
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
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header ref={headerRef} data-app-nav className="sticky top-0 z-30 border-b border-line/80 bg-panel/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 sm:px-5">
          <Link href="/trade" className="group flex min-h-[44px] items-center gap-2.5 pr-1">
            <img
              src="/art/studio-logo-192.webp"
              alt=""
              width={34}
              height={34}
              className="size-8 shrink-0 object-contain drop-shadow-[0_6px_10px_rgba(98,64,235,0.22)] transition-transform duration-200 group-hover:scale-105"
            />
            <span className="font-[family-name:var(--font-display)] text-lg font-bold tracking-tight text-ink">
              {APP_NAME}
            </span>
          </Link>

          <span className="order-2 flex w-full flex-wrap items-center gap-1.5 lg:order-none lg:w-auto">
            <Net on="devnet" />
            <Net on="mainnet" />
            {erDelegated && fastMode ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-up/25 bg-[#EBFBF4] px-2.5 py-0.5 text-xs font-semibold text-up">
                <span className="size-1.5 rounded-full bg-up" />
                {erVenue === "private" ? "MagicBlock · Private" : "MagicBlock · Fast"}{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-line bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">
                Solana · Standard{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            )}
          </span>

          <div className="order-1 ml-auto flex items-center gap-2 lg:order-last">
            {wallet?.adapter.name.startsWith("Devnet burner") && (
              <span className="hidden rounded-full bg-[#FFF4E2] px-2.5 py-1 text-xs font-medium text-[#8F5A0E] sm:inline-block">
                {wallet.adapter.name}
              </span>
            )}
            {me ? (
              <Button title="Disconnect" onClick={disconnect} className="font-mono text-xs sm:text-sm">
                {short(me)}
              </Button>
            ) : (
              <ConnectButton />
            )}
          </div>

          <nav
            aria-label="Primary"
            className="no-scrollbar order-last flex w-full items-center gap-1 overflow-x-auto rounded-full border border-line/80 bg-bg/90 p-1 lg:order-none lg:w-auto"
          >
            {nav.map(([href, label, n]) => {
              const active = path.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-all lg:min-h-[36px] ${
                    active
                      ? "studio-pill-active font-semibold text-ink"
                      : "text-dim hover:text-ink"
                  }`}
                >
                  {label}
                  {!!n && (
                    <span className="ml-1.5 inline-flex min-w-[20px] items-center justify-center rounded-full bg-accent-deep px-1.5 py-0.5 text-[11px] font-bold text-white">
                      {n}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      {threats.length > 0 && path !== "/security" && (
        <Link
          href="/security"
          className="flex min-h-[44px] items-center justify-center gap-2 border-b border-warn/40 bg-[#FFF3DF] px-4 py-2.5 text-center text-sm font-semibold text-[#7A4B0A] transition-colors hover:bg-[#FFE9C7]"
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
        <div className="mx-auto max-w-7xl px-4 py-5 text-xs leading-relaxed text-dim sm:px-5">
          Trades are devnet test money only. Prices, portfolios and wallet history are read from mainnet. Profile privacy is enforced by this app, not by the chain: Solana accounts are public, so anyone can read positions directly from the network, except positions held in MagicBlock · Private mode, which the private rollup hides from everyone but the owner's list.{" "}
          <a className="font-medium text-accent-deep underline underline-offset-2 hover:text-ink" href={`${REPO_URL}#what-is-and-is-not-private`}>
            How privacy works
          </a>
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
