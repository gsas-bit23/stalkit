import "server-only";
// This app's own state on devnet. Everything else about a wallet comes from mainnet, see mainnet.ts.
import { Connection, PublicKey } from "@solana/web3.js";
import { decode, describe, type Activity, type RawTx } from "./events";
import { devnetRpc, serverRpcUrl } from "./rpc";
import { fetchPositions, fetchTrader, getProgram, traderPda } from "../perp";

export async function readPortfolio(wallet: string) {
  const program = getProgram(new Connection(serverRpcUrl(), "confirmed"));
  const key = new PublicKey(wallet);
  const [positions, trader] = await Promise.all([fetchPositions(program, { owner: key }), fetchTrader(program, key)]);
  return { positions, collateral: trader?.collateral ?? 0 };
}

/** Latest actions in this app. Looked up by trader account, which also catches what others did to the wallet. Devnet keeps two weeks. */
export async function readActivity(wallet: string): Promise<Activity[]> {
  const { data } = await devnetRpc<{ data: RawTx[] }>("getTransactionsForAddress", [traderPda(new PublicKey(wallet)).toBase58(), {
    transactionDetails: "full", encoding: "json", limit: 40, commitment: "confirmed", maxSupportedTransactionVersion: 0, filters: { status: "succeeded" },
  }]);
  return data.flatMap(decode).flatMap((e) => describe(e, wallet) ?? []).slice(0, 15);
}
