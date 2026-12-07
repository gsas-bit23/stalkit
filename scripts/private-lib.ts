/** Shared helpers for the private-mode (MagicBlock TEE) devnet scripts. Every log line goes through
 *  redactTokens: TEE auth tokens never reach the terminal or a log file. */
import { appendFileSync, writeFileSync } from "node:fs";
import { Keypair, PublicKey, Transaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import nacl from "tweetnacl";
import bs58 from "bs58";
import { confirmErFast } from "../lib/er";
import { encodePrice, priceInstruction, type SignedPrice } from "../lib/oracle";
import { waitFreshFeed, type Venue } from "../lib/price-feeds";
import { getTeeToken, redactTokens, TEE_RPC_URL, teeConnection, teeExplorerTx } from "../lib/private-er";
import { usd, type Market, type MarketInfo } from "../lib/perp";
import { program } from "./lib";

export const APP = process.env.APP_URL || "https://stalkit.vercel.app";

export function logger(file: string) {
  writeFileSync(file, `# ${new Date().toISOString()}\n`);
  return (...a: unknown[]) => {
    const line = redactTokens(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
    console.log(line);
    appendFileSync(file, line + "\n");
  };
}

export const signFn = (kp: Keypair) => async (m: Uint8Array) => nacl.sign.detached(m, kp.secretKey);
export async function teeFor(kp: Keypair) {
  const token = await getTeeToken(kp.publicKey, signFn(kp));
  return { token, conn: teeConnection(token), url: `${TEE_RPC_URL}?token=${token}` };
}

export type Sent = { step: string; layer: "Solana" | "TEE"; sig: string; ms: number };
export const sent: Sent[] = [];

/** Sends to the TEE (or any ER) with `signers[0]` paying; prices go first. Throws with logs on failure. */
export async function teeSend(conn: Connection, step: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], signers: Keypair[], prices: TransactionInstruction[] = [], log: (...a: unknown[]) => void = console.log) {
  const all = await Promise.all(ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...prices, ...all);
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  try {
    await confirmErFast(conn, sig, 30_000);
  } catch (e) {
    const t = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null);
    log(`✗ [TEE] ${step}: ${sig}`, t?.meta?.logMessages?.slice(-12) ?? String(e));
    throw new Error(`${step} failed: ${(t?.meta?.logMessages ?? []).find((l) => /Error Code|failed/.test(l)) ?? String(e)}`);
  }
  const ms = Math.round(performance.now() - t0);
  sent.push({ step, layer: "TEE", sig, ms });
  log(`✓ [TEE ${ms}ms] ${step}: ${sig}`);
  return sig;
}

/** Waits for a fresh on-chain trustless price on `conn` for `venue` ("er" = Lazer if configured, else Pyth; "l1" = Pyth). */
export const trustlessPrice = (conn: Connection, m: Market, venue: Venue) => waitFreshFeed(conn, m, venue);

/** Raw JSON-RPC, so we record exactly what each observer gets back. */
export async function rpc(url: string, method: string, params: unknown[]) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return { http: r.status, json: await r.json().catch(() => null) };
  } catch (e) {
    return { http: 0, json: { error: String(e) } };
  }
}

export type PositionView = { owner: string; market: string; side: string; size: number; entry: number; margin: number; openedAt: number } | null;
export function decodePosition(b64?: string): PositionView | "undecodable" {
  if (!b64) return null;
  try {
    const p = program.coder.accounts.decode("position", Buffer.from(b64, "base64"));
    return { owner: p.owner.toBase58(), market: p.market.toBase58(), side: p.size.isZero() ? "none" : p.isLong ? "LONG" : "SHORT", size: Number(p.size) / 1e9, entry: Number(p.entryPrice) / 1e10, margin: p.margin.toNumber() / 1e6, openedAt: p.openedAt.toNumber() };
  } catch {
    return "undecodable";
  }
}
/** What `url` returns for a position account: null (hidden), the decoded fields, or who owns it. */
export async function readPosition(url: string, address: PublicKey) {
  const r = await rpc(url, "getAccountInfo", [address.toBase58(), { encoding: "base64", commitment: "confirmed" }]);
  const v = r.json?.result?.value;
  if (!v) return { visible: false, summary: r.json?.error ? `error ${JSON.stringify(r.json.error).slice(0, 80)}` : "value: null" };
  const d = decodePosition(v.data?.[0]);
  return { visible: true, owner: v.owner as string, position: d, summary: `owner program ${String(v.owner).slice(0, 6)}…, ${typeof d === "object" && d ? `${d.side} ${d.size} @ ${d.entry.toFixed(4)} margin ${d.margin}, owner ${d.owner.slice(0, 6)}…` : JSON.stringify(d)}` };
}
export async function readTx(url: string, sig: string) {
  const r = await rpc(url, "getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  const t = r.json?.result;
  if (!t) return "null";
  const keys = t.transaction?.message?.accountKeys?.length ?? 0, ixs = t.transaction?.message?.instructions?.length ?? 0, logs = t.meta?.logMessages?.length ?? 0;
  return keys || ixs || logs ? `full (${keys} keys, ${ixs} ix, ${logs} logs)` : "redacted shell (0 keys, 0 ix, 0 logs)";
}

/** Waits until the TEE (seen through `url`, which must be a member's) shows `address`. */
export async function waitVisible(url: string, address: PublicKey, timeoutMs = 45_000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    const r = await rpc(url, "getAccountInfo", [address.toBase58(), { encoding: "base64" }]);
    if (r.json?.result?.value) return true;
  }
  return false;
}

// ------------------------------------------------------------------ devnet test market for the liquidation demo

/** A market that exists only to demonstrate liquidation: a real market cannot be opened unhealthy (the leverage
 *  cap is always looser than maintenance), and real prices rarely move 5% during a test. Its "feed" is not a
 *  Pyth feed; the script signs its prices with the same oracle key the server uses. It is NOT in lib/markets.json. */
export const TEST_FEED = createHash("sha256").update("stalkit-private-liquidation-test").digest("hex");
export function testMarketInfo(index: number): MarketInfo {
  return { index, symbol: "PRIVTEST", name: "Private liquidation test", feedId: TEST_FEED, priceFeed: PublicKey.default.toBase58(), oracle: "signed-demo", maxLeverage: 10, maintenanceBps: 500, feeBps: 10, oiCap: 100_000, chart: null, paused: true };
}
export function signTestPrice(oracleSigner: Keypair, market: string, price: number, publishTime: number): TransactionInstruction {
  const f = { market, feed_id: TEST_FEED, price: `${Math.round(price * 1e8)}`, conf: "0", expo: -8, publish_time: publishTime };
  const p: SignedPrice = { ...f, symbol: "PRIVTEST", signer: oracleSigner.publicKey.toBase58(), signature: bs58.encode(nacl.sign.detached(encodePrice(f), oracleSigner.secretKey)) };
  return priceInstruction(p);
}
export const explorerL1 = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export { teeExplorerTx, usd };
