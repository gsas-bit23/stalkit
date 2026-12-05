import { readFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { priorityFee } from "../lib/fees";
import { freshPrice, priceInstruction } from "../lib/oracle";
import { getProgram, instructions, MARKETS, marketPda, type Market, type MarketInfo } from "../lib/perp";

const helius = process.env.HELIUS_API_KEY && `https://devnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`;
const RPC = process.env.RPC_URL || helius || "https://api.devnet.solana.com";
/** Safe to print: no API key. */
export const RPC_NAME = new URL(RPC).host;
export const isLocal = /^(127\.0\.0\.1|localhost)/.test(RPC_NAME);
if (!isLocal && !/devnet/.test(RPC_NAME)) throw new Error("Refusing to run: devnet or localhost only");

// RPC libraries put the endpoint in some error messages. Never let the key reach the terminal.
const redact = (s: string) => s.replace(/api-key=[\w-]+/g, "api-key=***");
const die = (e: unknown) => { console.error(redact(e instanceof Error ? e.stack ?? e.message : String(e))); process.exit(1); };
process.on("uncaughtException", die).on("unhandledRejection", die);

export const connection = new Connection(RPC, { commitment: "confirmed", ...(isLocal ? {} : { wsEndpoint: "wss://api.devnet.solana.com" }) });
export const program = getProgram(connection);
export const ix = instructions(program);
export const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
export const deployer = loadKey(process.env.DEPLOYER_KEYPAIR || "../solperp-notes/secrets/devnet-deployer.json");

export async function send(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(await priorityFee(connection, all), ...all), signers, { commitment: "confirmed" });
  console.log(`✓ ${label}\n  ${isLocal ? `local tx ${sig}` : `https://explorer.solana.com/tx/${sig}?cluster=devnet`}`);
  return sig;
}
export const fund = (to: PublicKey, sol: number) => SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: to, lamports: Math.round(sol * LAMPORTS_PER_SOL) });

/** Puts a market on chain unless it is already there. */
export async function listMarket(m: MarketInfo) {
  if (await program.account.market.fetchNullable(marketPda(m.index))) return console.log(`· ${m.symbol} already listed`);
  await send(`list ${m.symbol}-PERP (market ${m.index}, ${marketPda(m.index)})`, [ix.addMarket(deployer.publicKey, m)], deployer);
}
/** Where signed prices come from. Keepers and liquidators can use the same public route. */
export const APP_URL = process.env.APP_URL || "https://stalkit.vercel.app";
/** Put this in the transaction before any instruction that needs the price. */
export const price = async (m: Market) => priceInstruction(await freshPrice(m.symbol, { base: APP_URL, headroom: 8 }));
export const market = (symbol: string): Market => {
  const m = MARKETS.find((x) => x.symbol === symbol);
  if (!m) throw new Error(`${symbol} is not in lib/markets.json`);
  return m;
};
