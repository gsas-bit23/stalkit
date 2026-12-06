/** Opt-in DEVNET test wallet: a keypair in localStorage. Enabled by visiting `?burner=<name>`, so one
 *  browser can play several people in a demo. Never shown otherwise. Never use it for real funds. */
import { BaseMessageSignerWalletAdapter, WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { Keypair, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";

const FLAG = "burner:active";
export function activeBurner(): string | null {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(location.search).get("burner");
  if (q === "off") sessionStorage.removeItem(FLAG);
  else if (q && /^\w{1,20}$/.test(q)) sessionStorage.setItem(FLAG, q);
  return sessionStorage.getItem(FLAG);
}

export class BurnerAdapter extends BaseMessageSignerWalletAdapter {
  name: WalletName;
  url = "https://faucet.solana.com";
  icon = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMCAxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiByeD0iMiIgZmlsbD0iI2UwYTYzYSIvPjwvc3ZnPg==";
  readyState = WalletReadyState.Installed;
  supportedTransactionVersions = new Set(["legacy", 0] as const);
  connecting = false;
  private key: Keypair | null = null;

  constructor(private who: string) { super(); this.name = `Devnet burner (${who})` as WalletName; }
  get publicKey() { return this.key?.publicKey ?? null; }

  async connect() {
    const slot = `burner:${this.who}`, saved = localStorage.getItem(slot);
    this.key ??= saved ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved))) : Keypair.generate();
    if (!saved) localStorage.setItem(slot, JSON.stringify([...this.key.secretKey]));
    // Always announce: React may mount the provider twice and drop the first listener.
    this.emit("connect", this.key.publicKey);
  }
  async disconnect() { this.key = null; this.emit("disconnect"); }
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if ("version" in tx) tx.sign([this.key!]); else (tx as Transaction).partialSign(this.key!);
    return tx;
  }
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    for (const tx of txs) await this.signTransaction(tx);
    return txs;
  }
  async signMessage(m: Uint8Array) { return nacl.sign.detached(m, this.key!.secretKey); }
}
