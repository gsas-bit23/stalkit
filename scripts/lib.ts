import { readFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { priorityFee } from "../lib/fees";
import { freshPrice, priceInstruction } from "../lib/oracle";
import { BN } from "@coral-xyz/anchor";
import { fetchErLedger, getProgram, instructions, MARKETS, marketPda, PROGRAM_ID, usd, type Market, type MarketInfo } from "../lib/perp";
import { feedStatus, maxAgeOf } from "../lib/price-feeds";
import { buildPostedPriceTxs, consumerTxIndex, fetchPythUpdates } from "../lib/pyth-post";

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
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(await priorityFee(APP_URL), ...all), signers, { commitment: "confirmed" });
  console.log(`✓ ${label}\n  ${isLocal ? `local tx ${sig}` : `https://explorer.solana.com/tx/${sig}?cluster=devnet`}`);
  return sig;
}
/** ER trades are bounded by capacity reserved on Solana first (audit #1). Reserves `perSide` USD of each market
 *  for `owner`'s ER session unless its ErLedger already holds at least that; call before delegating the ErLedger. */
export async function reserveEr(owner: Keypair, markets: { address: string; symbol: string }[], perSide: number) {
  const ledger = await fetchErLedger(program, owner.publicKey);
  const ixs = markets.flatMap((m) => {
    const d = ledger?.deltas.find((x) => x.market === m.address);
    const need = (have = 0) => usd(Math.max(0, perSide - have));
    const [l, s] = [need(d?.reservedLong), need(d?.reservedShort)];
    return l.isZero() && s.isZero() ? [] : [ix.reserveEr(owner.publicKey, m.address, l, s)];
  });
  if (ixs.length) await send(`reserve_er_capacity ${markets.map((m) => m.symbol).join(", ")} (${perSide} USD per side)`, ixs, owner);
}
/** Sends an L1 instruction bundle that reads a Pyth price feed. Uses the sponsored shard-0 push account when
 *  fresh enough (5 s inside the market's age limit); otherwise posts a fresh Wormhole-verified Pyth update via /api/oracle/update + lib/pyth-post.ts
 *  and closes the temporary update account afterwards. */
export async function sendPricedL1(
  label: string,
  m: Market,
  ixs: (Promise<TransactionInstruction> | TransactionInstruction)[],
  ...signers: Keypair[]
) {
  let u: Awaited<ReturnType<typeof fetchPythUpdates>> | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const s = await feedStatus(connection, m, "l1");
    if (s.ok && s.age <= maxAgeOf(m) - 5) return send(label, ixs, ...signers);
    try {
      u = await fetchPythUpdates([m.feedId], { base: APP_URL });
      break;
    } catch (e) {
      lastErr = e;
      if (attempt < 4) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  if (!u) throw lastErr;
  const all = await Promise.all(ixs);
  const txs = await buildPostedPriceTxs({
    connection,
    payer: signers[0].publicKey,
    feedIds: [m.feedId],
    updates: u.map((x) => x.update),
    ixs: all,
    microLamports: 5_000,
  });
  const mainIdx = consumerTxIndex(txs, PROGRAM_ID);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const sigs: string[] = [];
  let mainErr: unknown = null;
  for (let i = 0; i < txs.length; i++) {
    const { tx, signers: ephem } = txs[i];
    if (mainErr && i <= mainIdx) continue;
    tx.message.recentBlockhash = blockhash;
    const req = new Set(tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58()));
    const needed = [...signers, ...ephem].filter((k) => req.has(k.publicKey.toBase58()));
    tx.sign(needed);
    try {
      const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
      const c = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (c.value.err) throw new Error(`${label}: ${sig} failed ${JSON.stringify(c.value.err)}`);
      sigs[i] = sig;
    } catch (e) {
      if (i === mainIdx) {
        mainErr = e;
        continue;
      }
      if (!mainErr) throw e;
    }
  }
  if (mainErr) throw mainErr;
  const main = sigs[mainIdx];
  console.log(`✓ ${label} (posted fresh Pyth update, source ${u[0].source})\n  ${isLocal ? `local tx ${main}` : `https://explorer.solana.com/tx/${main}?cluster=devnet`}`);
  return main;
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
