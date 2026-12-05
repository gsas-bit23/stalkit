import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { decode, describe, type Activity, type RawTx } from "./events";
import { heliusRpc, serverRpcUrl } from "./rpc";
import { fetchPositions, fetchTrader, getProgram, MINT, traderPda } from "../perp";

export async function readPortfolio(wallet: string) {
  const program = getProgram(new Connection(serverRpcUrl(), "confirmed"));
  const key = new PublicKey(wallet);
  const [positions, trader] = await Promise.all([fetchPositions(program, { owner: key }), fetchTrader(program, key)]);
  return { positions, collateral: trader?.collateral ?? 0 };
}

/** Latest actions in this app. Looked up by trader account, which also catches what others did to the wallet. Devnet keeps two weeks. */
export async function readActivity(wallet: string): Promise<Activity[]> {
  const { data } = await heliusRpc<{ data: RawTx[] }>("getTransactionsForAddress", [traderPda(new PublicKey(wallet)).toBase58(), {
    transactionDetails: "full", encoding: "json", limit: 40, commitment: "confirmed", maxSupportedTransactionVersion: 0, filters: { status: "succeeded" },
  }]);
  return data.flatMap(decode).flatMap((e) => describe(e, wallet) ?? []).slice(0, 15);
}

type Asset = { id: string; interface: string; content?: { metadata?: { name?: string; symbol?: string } }; token_info?: { balance?: number; decimals?: number; symbol?: string } };
export type Holdings = { sol: number; tokens: { mint: string; name: string; amount: number }[] };

export async function readHoldings(wallet: string): Promise<Holdings> {
  const r = await heliusRpc<{ items: Asset[]; nativeBalance?: { lamports: number } }>("getAssetsByOwner", {
    ownerAddress: wallet, page: 1, limit: 50, options: { showFungible: true, showNativeBalance: true },
  });
  const name = (a: Asset) => (a.id === MINT.toBase58() ? "mUSDC" : a.token_info?.symbol || a.content?.metadata?.symbol || a.content?.metadata?.name || "");
  return {
    sol: (r.nativeBalance?.lamports ?? 0) / 1e9,
    tokens: r.items.map((a) => ({ mint: a.id, name: name(a).slice(0, 32), amount: a.token_info?.balance != null ? a.token_info.balance / 10 ** (a.token_info.decimals ?? 0) : 1 })),
  };
}
