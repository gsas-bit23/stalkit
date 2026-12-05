"use client";
import { useEffect, useState, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import type { Adapter } from "@solana/wallet-adapter-base";
import "@solana/wallet-adapter-react-ui/styles.css";
import { browserRpcUrl, PUBLIC_WS } from "@/lib/config";
import { activeBurner, BurnerAdapter } from "@/lib/burner";
import { AppState } from "./app-state";

export function Providers({ children }: { children: ReactNode }) {
  // Wallets only exist in the browser, so build the list after mount.
  const [wallets, setWallets] = useState<Adapter[]>([]);
  useEffect(() => {
    const who = activeBurner();
    const burner = who ? new BurnerAdapter(who) : null;
    if (burner) localStorage.setItem("walletName", JSON.stringify(burner.name));
    setWallets([...(burner ? [burner] : []), new PhantomWalletAdapter(), new SolflareWalletAdapter()]);
  }, []);
  return (
    <ConnectionProvider endpoint={browserRpcUrl()} config={{ commitment: "confirmed", wsEndpoint: PUBLIC_WS }}>
      <WalletProvider wallets={wallets} autoConnect key={wallets.length}>
        <WalletModalProvider><AppState>{children}</AppState></WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
