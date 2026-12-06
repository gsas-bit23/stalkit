import "server-only";
// This app's own state on devnet. Everything else about a wallet comes from mainnet, see mainnet.ts.
import { Connection, PublicKey } from "@solana/web3.js";
import { decode, describe, type Activity, type RawTx } from "./events";
import { devnetRpc, serverRpcUrl } from "./rpc";
import { fetchPositions, fetchTrader, getProgram, traderPda } from "../perp";
import { ER_RPC_URL } from "../er";

export async function readPortfolio(wallet: string) {
  const program = getProgram(new Connection(serverRpcUrl(), "confirmed"));
  const key = new PublicKey(wallet);
  const [positions, trader] = await Promise.all([fetchPositions(program, { owner: key }), fetchTrader(program, key)]);
  return { positions, collateral: trader?.collateral ?? 0 };
}

/** Latest actions in this app, read straight from this program's own history (no webhook, so it works in
 *  previews and locally for whatever program id is deployed). Looked up by trader account, which also catches
 *  what others did to the wallet. Solana L1 via Helius (devnet keeps two weeks), plus the PUBLIC MagicBlock
 *  Fast ER, where Fast-mode trades run. The private TEE is never read: private positions stay hidden. */
export async function readActivity(wallet: string): Promise<Activity[]> {
  const trader = traderPda(new PublicKey(wallet)).toBase58();
  const [l1, er] = await Promise.all([
    devnetRpc<{ data: RawTx[] }>("getTransactionsForAddress", [trader, {
      transactionDetails: "full", encoding: "json", limit: 40, commitment: "confirmed", maxSupportedTransactionVersion: 1, filters: { status: "succeeded" },
    }]).then((r) => r.data),
    readErTxs(trader).catch(() => [] as RawTx[]),
  ]);
  return mergeActivity(wallet, l1, er);
}

/** Decodes and describes both layers, newest first; ER items are flagged so the UI links the ER explorer. */
export function mergeActivity(wallet: string, l1: RawTx[], er: RawTx[], max = 15): Activity[] {
  const items = [
    ...l1.flatMap(decode).flatMap((e) => describe(e, wallet) ?? []),
    ...er.flatMap(decode).flatMap((e) => { const a = describe(e, wallet); return a ? [{ ...a, er: true }] : []; }),
  ];
  const seen = new Set<string>();
  return items.filter((a) => !seen.has(a.key) && seen.add(a.key)).sort((a, b) => b.time - a.time).slice(0, max);
}

async function erRpc<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(ER_RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(6_000), cache: "no-store" });
  const j = await r.json();
  if (j.error) throw new Error(`${method} failed`);
  return j.result as T;
}
async function readErTxs(address: string, limit = 15): Promise<RawTx[]> {
  const sigs = await erRpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [address, { limit, commitment: "confirmed" }]);
  const txs = await Promise.all(sigs.filter((s) => !s.err).map((s) =>
    erRpc<RawTx | null>("getTransaction", [s.signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]).catch(() => null)));
  return txs.filter((t): t is RawTx => !!t);
}
