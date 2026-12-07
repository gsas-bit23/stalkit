/** Trustless price sources (no Stalkit server in the loop). Mirrors programs/solperp/src/oracle.rs exactly:
 *  the same checks run here so the app can tell, before signing, whether the program will accept a feed,
 *  and so they are unit tested (tests/oracle-check.test.ts).
 *
 *  - Standard (Solana): Pyth receiver PriceUpdateV2. Pyth's sponsored push-oracle PDA, shard 0, at
 *    PDA([shard u16 LE, feed id], pythWSnsw…). Anyone may post a newer Wormhole-verified update to it.
 *  - Fast / Private (MagicBlock ERs): MagicBlock real-time oracle (Pyth Lazer, written by MagicBlock inside
 *    every devnet ER) at PDA(["price_feed","pyth-lazer", id], PriCems…) when the market has a Lazer id;
 *    otherwise the Solana Pyth account above, which the ER clones and keeps in sync.
 *  - SignedDemo (PRIVTEST only): server-signed price in an Ed25519 instruction (lib/oracle.ts). */
import { PublicKey, type AccountInfo, type Connection } from "@solana/web3.js";

export const PYTH_RECEIVER = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const PYTH_PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
export const MAGICBLOCK_ORACLE = new PublicKey("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
export const PRICE_UPDATE_V2 = Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]);
export const PRICE_UPDATE_V3 = Buffer.from([234, 161, 14, 36, 172, 239, 15, 232]);
/** Default Pyth age limit; a market may have its own (`maxPriceAge`, set on chain by set_max_price_age). */
export const PYTH_MAX_AGE = 15;
export const LAZER_MAX_AGE = 10;
export const MAX_FUTURE = 10;
export const MAX_CONF_BPS = 100n;
export const PRICE_DECIMALS = 10;
export const MIN_EXPO = -18;

/** Where an instruction runs. "any" = add/remove margin, which work on both layers. */
export type Venue = "l1" | "er" | "any";
export type OracleKind = "pyth" | "signed-demo";
/** What price-feeds needs to know about a market. */
export type FeedMarket = { feedId: string; lazerId?: number; lazerExpo?: number; oracle?: OracleKind; maxPriceAge?: number };
/** The Pyth age limit the program applies to this market. */
export const maxAgeOf = (m: FeedMarket) => m.maxPriceAge || PYTH_MAX_AGE;

export const pythFeedAccount = (feedIdHex: string, shard = 0) => {
  const s = Buffer.alloc(2);
  s.writeUInt16LE(shard);
  return PublicKey.findProgramAddressSync([s, Buffer.from(feedIdHex, "hex")], PYTH_PUSH_ORACLE)[0];
};
export const lazerFeedAccount = (lazerId: number) =>
  PublicKey.findProgramAddressSync([Buffer.from("price_feed"), Buffer.from("pyth-lazer"), Buffer.from(String(lazerId))], MAGICBLOCK_ORACLE)[0];

/** The account to pass as `price_feed`. ER instructions use the Lazer feed when the market has one (the program
 *  requires it there); Solana and margin instructions use the Pyth receiver account. */
export function priceFeedFor(m: FeedMarket, venue: Venue): PublicKey {
  if (venue === "er" && m.lazerId) return lazerFeedAccount(m.lazerId);
  return pythFeedAccount(m.feedId);
}

export type ParsedFeed = { full: boolean; feedId: string; price: bigint; conf: bigint; expo: number; publishTime: number };
export function parseFeed(data: Buffer, disc: Buffer): ParsedFeed {
  if (data.length < 42 || !data.subarray(0, 8).equals(disc)) throw new OracleError("BadOracle");
  const vl = data[40];
  if (vl !== 0 && vl !== 1) throw new OracleError("BadOracle");
  let o = vl === 0 ? 42 : 41;
  if (data.length < o + 60) throw new OracleError("BadOracle");
  const feedId = data.subarray(o, o + 32).toString("hex");
  o += 32;
  return { full: vl === 1, feedId, price: data.readBigInt64LE(o), conf: data.readBigUInt64LE(o + 8), expo: data.readInt32LE(o + 16), publishTime: Number(data.readBigInt64LE(o + 20)) };
}

export class OracleError extends Error {
  constructor(public code: "BadOracle" | "StalePrice" | "PriceUncertain" | "WrongFeed" | "WrongFeedOwner" | "NotFullyVerified") { super(code); }
}

/** `v * 10^expo` with 10 decimals; throws instead of overflowing a u64, like the program. */
export function normalize(v: bigint, expo: number): bigint {
  if (!Number.isInteger(expo) || expo < MIN_EXPO || expo > 0) throw new OracleError("BadOracle");
  const shift = expo + PRICE_DECIMALS;
  const out = shift < 0 ? v / 10n ** BigInt(-shift) : v * 10n ** BigInt(shift);
  if (out < 0n || out > 0xffff_ffff_ffff_ffffn) throw new OracleError("BadOracle");
  return out;
}

/** Same as oracle::check. Returns price and conf with 10 decimals. */
export function checkPrice(price: bigint, conf: bigint, expo: number, publishTime: number, now: number, maxAge: number) {
  if (publishTime > now + MAX_FUTURE) throw new OracleError("StalePrice");
  if (now - publishTime > maxAge) throw new OracleError("StalePrice");
  if (price <= 0n) throw new OracleError("BadOracle");
  if (conf * 10_000n > price * MAX_CONF_BPS) throw new OracleError("PriceUncertain");
  const out = { price: normalize(price, expo), conf: normalize(conf, expo) };
  if (out.price === 0n) throw new OracleError("BadOracle");
  return out;
}

/** Same decision as oracle::read_price for a PythPull market. */
export function verifyFeed(m: FeedMarket, key: PublicKey, acc: Pick<AccountInfo<Buffer>, "owner" | "data">, now: number, venue: Venue) {
  const useLazer = !!m.lazerId && (venue === "er" || (venue === "any" && acc.owner.equals(MAGICBLOCK_ORACLE)));
  if (useLazer) {
    if (!acc.owner.equals(MAGICBLOCK_ORACLE)) throw new OracleError("WrongFeedOwner");
    if (!key.equals(lazerFeedAccount(m.lazerId!))) throw new OracleError("WrongFeed");
    const f = parseFeed(acc.data, PRICE_UPDATE_V3);
    if (!f.full) throw new OracleError("NotFullyVerified");
    return { ...checkPrice(f.price, f.conf, m.lazerExpo ?? -8, f.publishTime, now, LAZER_MAX_AGE), publishTime: f.publishTime, source: "magicblock-lazer" as const };
  }
  if (!acc.owner.equals(PYTH_RECEIVER)) throw new OracleError("WrongFeedOwner");
  const f = parseFeed(acc.data, PRICE_UPDATE_V2);
  if (f.feedId !== m.feedId.toLowerCase()) throw new OracleError("WrongFeed");
  if (!f.full) throw new OracleError("NotFullyVerified");
  return { ...checkPrice(f.price, f.conf, f.expo, f.publishTime, now, maxAgeOf(m)), publishTime: f.publishTime, source: "pyth-receiver" as const };
}

export type FeedStatus = { ok: true; price: number; conf: number; age: number; source: string; account: string } | { ok: false; reason: string; account: string };

/** Reads the feed this venue would use and runs the program's checks against `conn`'s view of it (an ER's
 *  clone for ER venues). `now` defaults to this computer's clock. */
export async function feedStatus(conn: Connection, m: FeedMarket, venue: Venue, now = Math.floor(Date.now() / 1000)): Promise<FeedStatus> {
  if (m.oracle === "signed-demo") return { ok: false, reason: "Demo market: server-signed price", account: "" };
  const key = priceFeedFor(m, venue);
  const account = key.toBase58();
  const acc = await conn.getAccountInfo(key, "confirmed").catch(() => null);
  if (!acc) return { ok: false, reason: "No price account on this layer", account };
  try {
    const r = verifyFeed(m, key, acc, now, venue);
    return { ok: true, price: Number(r.price) / 1e10, conf: Number(r.conf) / 1e10, age: now - r.publishTime, source: r.source, account };
  } catch (e) {
    const code = e instanceof OracleError ? e.code : "BadOracle";
    return { ok: false, reason: code === "StalePrice" ? "No fresh trustless price right now" : code, account };
  }
}

/** Waits (up to `timeoutMs`) until the program would accept this venue's feed, leaving `headroom` seconds. */
export async function waitFreshFeed(conn: Connection, m: FeedMarket, venue: Venue, o: { headroom?: number; timeoutMs?: number; onWait?: () => void } = {}) {
  const headroom = o.headroom ?? 5;
  const max = (venue === "er" && m.lazerId ? LAZER_MAX_AGE : maxAgeOf(m)) - headroom;
  for (const end = Date.now() + (o.timeoutMs ?? 60_000); ; await new Promise((r) => setTimeout(r, 1500))) {
    const s = await feedStatus(conn, m, venue);
    if (s.ok && s.age <= max) return s;
    if (Date.now() > end) throw new Error(`No fresh trustless price for this market (${s.ok ? `${s.age}s old` : s.reason}). Trading is paused until Pyth updates it.`);
    o.onWait?.();
  }
}
