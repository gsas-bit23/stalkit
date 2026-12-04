import { readFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { getProgram, instructions } from "../lib/perp";

export const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
export const isLocal = /127\.0\.0\.1|localhost/.test(RPC);
if (!isLocal && !/devnet/.test(RPC)) throw new Error("Refusing to run: devnet or localhost only");

export const connection = new Connection(RPC, "confirmed");
export const program = getProgram(connection);
export const ix = instructions(program);
export const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
export const deployer = loadKey(process.env.DEPLOYER_KEYPAIR || "../solperp-notes/secrets/devnet-deployer.json");

export async function send(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(...(await Promise.all(ixs))), signers, { commitment: "confirmed" });
  console.log(`✓ ${label}\n  ${isLocal ? `local tx ${sig}` : `https://explorer.solana.com/tx/${sig}?cluster=devnet`}`);
  return sig;
}
export const fund = (to: PublicKey, sol: number) => SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: to, lamports: sol * LAMPORTS_PER_SOL });
