"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { APP_NAME, REPO_URL, explorerTx } from "@/lib/config";
import { erExplorerTx } from "@/lib/er";
import { useApp, type Protected } from "./app-state";
import { Button, ConnectButton, Net, short } from "./ui";

export const underThreat = (t: Protected) => t.positions.some((p) => p.pendingOwner) || t.withdrawReadyAt > 0 || t.backupReadyAt > 0;

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { me, inbox, incoming, guarded, toast, setToast, deployed, erDelegated, erVenue, fastMode, lastLatencyMs } = useApp();
  const { disconnect, wallet } = useWallet();
  const unread = inbox?.notifications.filter((n) => !n.read).length ?? 0;
  const threats = guarded.filter(underThreat);
  const nav: [string, string, number?][] = [
    ["/", "Trade", incoming.length], ["/people", "People"], ["/messages", "Messages"], ["/notifications", "Notifications", unread], ["/security", "Security", threats.length], ["/private", "Private"], ["/profile", "Profile"],
  ];
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-3 px-5 py-3">
          <Link href="/" className="text-lg font-semibold tracking-tight">{APP_NAME}</Link>
          <span className="flex items-center gap-1.5">
            <Net on="devnet" /><Net on="mainnet" />
            {erDelegated && fastMode ? (
              <span className="rounded bg-up/15 px-2 py-0.5 text-xs font-medium text-up">
                {erVenue === "private" ? "MagicBlock · Private" : "MagicBlock · Fast"}{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            ) : (
              <span className="rounded bg-raised px-2 py-0.5 text-xs text-dim">
                Solana · Standard{lastLatencyMs !== null ? ` ${lastLatencyMs}ms` : ""}
              </span>
            )}
          </span>
          <nav className="order-last flex w-full gap-5 overflow-x-auto text-sm lg:order-none lg:w-auto">
            {nav.map(([href, label, n]) => (
              <Link key={href} href={href} className={`whitespace-nowrap py-1 ${(href === "/" ? path === "/" : path.startsWith(href)) ? "text-ink" : "text-dim hover:text-ink"}`}>
                {label}{!!n && <span className="ml-1.5 rounded-full bg-accent px-1.5 text-xs font-semibold text-bg">{n}</span>}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {wallet?.adapter.name.startsWith("Devnet burner") && <span className="text-xs text-warn">{wallet.adapter.name}</span>}
            {me ? <Button title="Disconnect" onClick={disconnect}>{short(me)}</Button> : <ConnectButton />}
          </div>
        </div>
      </header>
      {threats.length > 0 && path !== "/security" && (
        <Link href="/security" className="bg-warn px-5 py-2.5 text-center text-sm font-medium text-bg">
          Funds are being moved out of {short(threats[0].wallet)}, a wallet you protect. Review now
        </Link>
      )}
      {!deployed && <p className="bg-raised px-5 py-2 text-center text-sm text-dim">The trading program is not live on devnet yet. Prices and social features work.</p>}
      <main className="mx-auto w-full max-w-7xl flex-1 px-5 py-6">{children}</main>
      <footer className="border-t border-line">
        <div className="mx-auto max-w-7xl px-5 py-5 text-xs leading-relaxed text-dim">
          Trades are devnet test money only. Prices, portfolios and wallet history are read from mainnet. Profile privacy is enforced by this app, not by the chain: Solana accounts are public, so anyone can read positions directly from the network, except positions held in MagicBlock · Private mode, which the private rollup hides from everyone but the owner's list. <a className="underline" href={`${REPO_URL}#what-is-and-is-not-private`}>How privacy works</a>
        </div>
      </footer>
      {toast && (
        <div role="status" className="fixed right-5 bottom-5 z-50 flex max-w-sm items-center gap-3 rounded-lg border border-line bg-raised px-4 py-3 text-sm shadow-xl">
          <span className={`size-2 shrink-0 rounded-full ${toast.kind === "ok" ? "bg-up" : toast.kind === "error" ? "bg-down" : "animate-pulse bg-accent"}`} />
          <span>{toast.text}</span>
          {toast.sig && <a className="text-accent underline" target="_blank" href={toast.er ? erExplorerTx(toast.sig) : explorerTx(toast.sig)}>View</a>}
          <button aria-label="Dismiss" className="text-dim" onClick={() => setToast(null)}>✕</button>
        </div>
      )}
    </div>
  );
}
