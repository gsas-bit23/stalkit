"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import type { Adapter, WalletError } from "@solana/wallet-adapter-base";
import "@solana/wallet-adapter-react-ui/styles.css";
import { browserRpcUrl, PUBLIC_WS } from "@/lib/config";
import { activeBurner, BurnerAdapter } from "@/lib/burner";
import { AppState, WALLET_ERROR_EVENT } from "./app-state";
import { ThemeSync } from "@/components/theme";

const CONNECT_ERRORS = new Set(["WalletConnectionError", "WalletWindowClosedError", "WalletWindowBlockedError", "WalletTimeoutError", "WalletLoadError"]);

export function Providers({ children }: { children: ReactNode }) {
  // Wallets only exist in the browser, so build the list after mount.
  const [wallets, setWallets] = useState<Adapter[]>([]);
  useEffect(() => {
    const who = activeBurner();
    const burner = who ? new BurnerAdapter(who) : null;
    if (burner) localStorage.setItem("walletName", JSON.stringify(burner.name));
    setWallets([...(burner ? [burner] : []), new PhantomWalletAdapter(), new SolflareWalletAdapter()]);
  }, []);
  // Connection failures (rejected, closed, timed out) would otherwise only reach the console. Signing errors are
  // left to each action's own toast. AppState sits inside WalletProvider, so the message travels as an event.
  const onError = useCallback((e: WalletError, adapter?: Adapter) => {
    if (!CONNECT_ERRORS.has(e.name)) return;
    const why = e.name === "WalletTimeoutError" ? "it timed out" : e.name === "WalletWindowClosedError" || /reject/i.test(e.message) ? "the request was rejected" : e.message || "it failed";
    window.dispatchEvent(new CustomEvent(WALLET_ERROR_EVENT, { detail: `${adapter?.name ?? "Wallet"} didn't connect: ${why}. Unlock it and try again.` }));
  }, []);
  return (
    <ConnectionProvider endpoint={browserRpcUrl()} config={{ commitment: "confirmed", wsEndpoint: PUBLIC_WS }}>
      <WalletProvider wallets={wallets} autoConnect onError={onError} key={wallets.length}>
        <WalletModalProvider><ThemeSync /><AppState>{children}</AppState></WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
