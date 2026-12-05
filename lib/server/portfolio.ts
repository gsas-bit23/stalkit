import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { serverRpcUrl } from "./rpc";
import { fetchPositions, fetchTrader, getProgram } from "../perp";

export async function readPortfolio(wallet: string) {
  const program = getProgram(new Connection(serverRpcUrl(), "confirmed"));
  const key = new PublicKey(wallet);
  const [positions, trader] = await Promise.all([fetchPositions(program, { owner: key }), fetchTrader(program, key)]);
  return { positions, collateral: trader?.collateral ?? 0 };
}
