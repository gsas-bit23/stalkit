/** Rebuilds a Hermes-format Pyth update ("PNAU" accumulator: Wormhole VAA + Merkle proof) from a recent
 *  MAINNET Pyth push-oracle transaction, so it can be re-posted on devnet without a Hermes API key.
 *
 *  Why: Hermes needs an API key since 2026-08 and devnet only keeps SOL (sometimes BTC) fresh. Pyth's
 *  mainnet pusher updates each sponsored feed every 10 to 60 seconds (measured 2026-12); each update tx carries the Merkle price
 *  update in `update_price_feed` and references an encoded-VAA account whose bytes were written by Wormhole
 *  `write_encoded_vaa` instructions. Concatenating those gives exactly what Hermes would have returned.
 *  Nothing is trusted from us or the RPC: the devnet Pyth receiver re-verifies every guardian signature
 *  and the Merkle proof, and the program then runs its own checks (owner, feed id, full verification, age).
 *
 *  Pure functions only (decoding is unit tested in tests/pyth-relay.test.ts). Fetching: lib/server/pyth-relay.ts. */
import bs58 from "bs58";
import { sha256 } from "@noble/hashes/sha2.js";

export const PUSH_ORACLE = "pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT";
export const WORMHOLE_RECEIVER = "HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ";

const disc = (name: string) => Buffer.from(sha256(new TextEncoder().encode(`global:${name}`))).subarray(0, 8);
export const UPDATE_PRICE_FEED = disc("update_price_feed");
/** sha256("account:PriceUpdateV2")[..8] */
export const PRICE_UPDATE_V2 = Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]);
export const WRITE_ENCODED_VAA = disc("write_encoded_vaa");
export const INIT_ENCODED_VAA = disc("init_encoded_vaa");

/** The shape of `getTransaction(..., { encoding: "json" })` that we need. */
export type JsonTx = {
  slot?: number; blockTime?: number | null;
  transaction: { signatures: string[]; message: { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[]; data: string }[] } };
  meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } | null } | null;
};

const keysOf = (t: JsonTx) => [...t.transaction.message.accountKeys, ...(t.meta?.loadedAddresses?.writable ?? []), ...(t.meta?.loadedAddresses?.readonly ?? [])];

export type MerkleUpdate = { message: Buffer; proof: Buffer[]; feedId: string; publishTime: number; encodedVaa: string; sig: string };

/** Price-feed message (type 0): id[32] price i64 conf u64 expo i32 publish_time i64 … (big endian). */
export function parsePriceMessage(m: Buffer) {
  if (m.length < 1 + 32 + 8 + 8 + 4 + 8 || m[0] !== 0) throw new Error("Not a Pyth price-feed message");
  return { feedId: m.subarray(1, 33).toString("hex"), price: m.readBigInt64BE(33), conf: m.readBigUInt64BE(41), expo: m.readInt32BE(49), publishTime: Number(m.readBigInt64BE(53)) };
}

/** A Pyth receiver `PriceUpdateV2` account: which feed, when it was published, and `posted_slot`, the slot of
 *  the transaction that last wrote it. Layout (borsh, little endian): disc 8 | write_authority 32 |
 *  verification_level (0 = Partial{u8}, 1 = Full) | feed_id 32 | price i64 | conf u64 | exponent i32 |
 *  publish_time i64 | prev_publish_time i64 | ema_price i64 | ema_conf u64 | posted_slot u64. */
export function readUpdateAccount(data: Buffer): { feedId: string; publishTime: number; postedSlot: number } | null {
  if (data.length < 42 || !data.subarray(0, 8).equals(PRICE_UPDATE_V2)) return null;
  const o = data[40] === 1 ? 41 : data[40] === 0 ? 42 : -1;
  if (o < 0 || data.length < o + 84 + 8) return null;
  return { feedId: data.subarray(o, o + 32).toString("hex"), publishTime: Number(data.readBigInt64LE(o + 52)), postedSlot: Number(data.readBigUInt64LE(o + 84)) };
}

/** All successful push-oracle `update_price_feed` instructions in a tx. */
export function decodeUpdates(t: JsonTx): MerkleUpdate[] {
  if (!t.meta || t.meta.err) return [];
  const keys = keysOf(t), out: MerkleUpdate[] = [];
  for (const ix of t.transaction.message.instructions) {
    if (keys[ix.programIdIndex] !== PUSH_ORACLE) continue;
    const d = Buffer.from(bs58.decode(ix.data));
    if (d.length < 8 || !d.subarray(0, 8).equals(UPDATE_PRICE_FEED)) continue;
    let o = 8;
    const ml = d.readUInt32LE(o); o += 4;
    const message = d.subarray(o, o + ml); o += ml;
    const n = d.readUInt32LE(o); o += 4;
    const proof: Buffer[] = [];
    for (let i = 0; i < n; i++, o += 20) proof.push(d.subarray(o, o + 20));
    if (o + 1 + 2 + 32 > d.length) continue;
    const p = parsePriceMessage(message);
    // Accounts: payer, receiver, encoded_vaa, config, treasury, price_feed_account, system_program.
    out.push({ message, proof, feedId: p.feedId, publishTime: p.publishTime, encodedVaa: keys[ix.accounts[2]], sig: t.transaction.signatures[0] });
  }
  return out;
}

/** Wormhole `write_encoded_vaa { index: u32, data: Vec<u8> }` chunks for one encoded-VAA account.
 *  `txs` must be newest first, starting at the update tx: the pusher reuses encoded-VAA accounts, so only the
 *  newest write per index counts, and older txs are ignored once the account's `init_encoded_vaa` is reached. */
export function vaaChunks(txs: JsonTx[], encodedVaa: string): { index: number; data: Buffer }[] {
  const seen = new Map<number, Buffer>();
  for (const t of txs) {
    if (!t.meta || t.meta.err) continue;
    const keys = keysOf(t);
    let init = false;
    // Within one tx, later instructions win.
    const local = new Map<number, Buffer>();
    for (const ix of t.transaction.message.instructions) {
      if (keys[ix.programIdIndex] !== WORMHOLE_RECEIVER) continue;
      const d = Buffer.from(bs58.decode(ix.data));
      if (d.length < 8) continue;
      // init: write_authority, encoded_vaa. write: write_authority, draft_vaa.
      if (keys[ix.accounts[1]] !== encodedVaa) continue;
      if (d.subarray(0, 8).equals(INIT_ENCODED_VAA)) { init = true; local.clear(); continue; }
      if (d.length < 16 || !d.subarray(0, 8).equals(WRITE_ENCODED_VAA)) continue;
      const index = d.readUInt32LE(8), len = d.readUInt32LE(12);
      local.set(index, d.subarray(16, 16 + len));
    }
    for (const [i, b] of local) if (!seen.has(i)) seen.set(i, b);
    if (init) break;
  }
  return [...seen].map(([index, data]) => ({ index, data }));
}

/** Joins chunks into the VAA. Throws on gaps; checks it is a v1 VAA carrying a Pyth accumulator root ("AUWV"). */
export function assembleVaa(chunks: { index: number; data: Buffer }[]): Buffer {
  const sorted = [...chunks].sort((a, b) => a.index - b.index);
  let at = 0;
  for (const c of sorted) { if (c.index !== at) throw new Error("VAA chunks have a gap"); at += c.data.length; }
  const vaa = Buffer.concat(sorted.map((c) => c.data));
  if (vaa.length < 6 || vaa[0] !== 1) throw new Error("Not a Wormhole v1 VAA");
  const body = 6 + vaa[5] * 66;
  // body: timestamp u32, nonce u32, emitter chain u16, emitter [32], sequence u64, consistency u8, payload
  if (vaa.length < body + 51 + 4 || vaa.subarray(body + 51, body + 55).toString("latin1") !== "AUWV") throw new Error("VAA is not a Pyth accumulator root");
  return vaa;
}

/** Hermes' binary format for one update: "PNAU" 1.0, no trailing header, proof type 0 (Wormhole Merkle). */
export function encodeAccumulator(vaa: Buffer, updates: { message: Buffer; proof: Buffer[] }[]): Buffer {
  const parts: Buffer[] = [Buffer.from("PNAU", "latin1"), Buffer.from([1, 0, 0, 0])];
  const vl = Buffer.alloc(2); vl.writeUInt16BE(vaa.length);
  parts.push(vl, vaa, Buffer.from([updates.length]));
  for (const u of updates) {
    const ml = Buffer.alloc(2); ml.writeUInt16BE(u.message.length);
    parts.push(ml, u.message, Buffer.from([u.proof.length]), ...u.proof);
  }
  return Buffer.concat(parts);
}
