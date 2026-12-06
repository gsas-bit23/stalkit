/** Signed prices: the message format, and how a transaction carries one. Must match programs/solperp/src/oracle.rs,
 *  which documents the byte layout. Nothing here is secret; the signing key lives in lib/server/oracle.ts. */
import { Ed25519Program, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";

export const DOMAIN = "stalkit-devnet-v1";
/** Oldest price the program accepts, in seconds. The live value is in the on-chain Oracle account. */
export const DEFAULT_MAX_AGE = 75;

/** What /api/oracle/price returns. price and conf are Pyth's integers: the real value is price * 10^expo. */
export type SignedPrice = {
  symbol: string; market: string; feed_id: string; price: string; conf: string; expo: number; publish_time: number;
  signer: string; signature: string;
  /** Mainnet PriceUpdateV2 account that produced this price (freshest valid shard). */
  account?: string;
};
type Fields = Pick<SignedPrice, "market" | "feed_id" | "price" | "conf" | "expo" | "publish_time">;

export function encodePrice(p: Fields): Buffer {
  const d = Buffer.alloc(109), v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  d.write(DOMAIN, 0, "ascii");
  d.set(new PublicKey(p.market).toBytes(), 17);
  d.set(Buffer.from(p.feed_id, "hex"), 49);
  v.setBigInt64(81, BigInt(p.price), true);
  v.setBigUint64(89, BigInt(p.conf), true);
  v.setInt32(97, p.expo, true);
  v.setBigInt64(101, BigInt(p.publish_time), true);
  return d;
}

/** Goes in the same transaction, before the instruction that uses the price. */
export const priceInstruction = (p: SignedPrice): TransactionInstruction =>
  Ed25519Program.createInstructionWithPublicKey({ publicKey: bs58.decode(p.signer), message: encodePrice(p), signature: bs58.decode(p.signature) });

/** How far this computer's clock is ahead of the server's, so that a wrong clock cannot make a price look old. */
let skew = 0;
export const ageOf = (p: { publish_time: number }) => Date.now() / 1000 - skew - p.publish_time;
/** Publish time on this computer's clock, for display. */
export const localTime = (p: { publish_time: number }) => p.publish_time + skew;
/** True when a prefetched signed price still has enough headroom to sign and land before `maxAge` expires on chain. */
export const isFreshEnough = (p: { publish_time: number }, maxAge = DEFAULT_MAX_AGE, headroom = 10) =>
  ageOf(p) <= maxAge - headroom;
/** Returns a prefetched signed price if it is fresh enough to send immediately, otherwise null so the caller refetches. */
export const pickFreshCached = (cached: SignedPrice | undefined, maxAge = DEFAULT_MAX_AGE, headroom = 10): SignedPrice | null =>
  cached && isFreshEnough(cached, maxAge, headroom) ? cached : null;

/** Signed prices of one market, or of all of them. */
export async function fetchSigned(base = "", symbol?: string, signal?: AbortSignal): Promise<SignedPrice[]> {
  const r = await fetch(`${base}/api/oracle/price${symbol ? `?symbol=${symbol}` : ""}`, { cache: "no-store", signal });
  const j = await r.json().catch(() => null);
  const date = Date.parse(r.headers.get("date") ?? "");
  if (date) skew = (Date.now() - date) / 1000;
  if (!r.ok) throw new Error(j?.error ?? "The price service is not responding");
  return symbol ? [j] : j;
}

/** Pyth refreshes these feeds about once a minute, so there may be nothing young enough to trade on yet.
 *  Waits for one that leaves `headroom` seconds to sign and land the transaction. */
export async function freshPrice(symbol: string, o: { base?: string; maxAge?: number; headroom?: number; onWait?: () => void } = {}): Promise<SignedPrice> {
  const limit = (o.maxAge ?? DEFAULT_MAX_AGE) - (o.headroom ?? 12);
  for (const end = Date.now() + 90_000; Date.now() < end; await new Promise((r) => setTimeout(r, 2000))) {
    const [p] = await fetchSigned(o.base, symbol);
    if (ageOf(p) <= limit) return p;
    o.onWait?.();
  }
  throw new Error(`Pyth has not updated ${symbol} for over a minute. Please try again shortly.`);
}
