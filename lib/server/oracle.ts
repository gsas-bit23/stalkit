import "server-only";
import { existsSync, readFileSync } from "node:fs";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { encodePrice, type SignedPrice } from "../oracle";
import { LIVE_MARKETS, marketPriceFeeds, STANDARD_MARKETS } from "../perp";
import { ApiError } from "./auth";
import { mainnetRpc } from "./rpc";

const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const DISCRIMINATOR = "22f123639d7ef4cd"; // sha256("account:PriceUpdateV2")[..8]
/** Short server cache (1s) so signed prices stay within ~1s of mainnet while coalescing concurrent polls. */
const CACHE_MS = 1000;

/** Base58 or a Solana keypair JSON array. Locally the file outside the repo is used. */
function loadSigner() {
  const file = "../solperp-notes/secrets/oracle-signer.json";
  const s = process.env.ORACLE_SIGNER_SECRET?.trim() || (process.env.VERCEL || !existsSync(/*turbopackIgnore: true*/ file) ? "" : readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
  if (!s) throw new Error("ORACLE_SIGNER_SECRET is not set");
  return nacl.sign.keyPair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s)) : bs58.decode(s));
}
let signer: nacl.SignKeyPair | undefined;

export type Account = { owner: string; data: [string, string] } | null;
type ParsedFields = Omit<SignedPrice, "signer" | "signature">;

const readMainnet = (keys: string[]) =>
  mainnetRpc<{ value: Account[] }>("getMultipleAccounts", [keys, { encoding: "base64", commitment: "confirmed" }])
    .then((r) => r.value, () => { throw new ApiError(502, "Mainnet prices are not available right now"); });

/** Same checks as Pyth's own SDK: owner, account type, full Wormhole verification, feed id. */
export function parseAccount(m: (typeof LIVE_MARKETS)[number], a: Account, account?: string): ParsedFields | null {
  const d = Buffer.from(a?.data[0] ?? "", "base64");
  if (a?.owner !== PYTH_RECEIVER || d.length < 101 || d.toString("hex", 0, 8) !== DISCRIMINATOR || d[40] !== 1 || d.toString("hex", 41, 73) !== m.feedId) return null;
  return {
    symbol: m.symbol, market: new PublicKey(m.address).toBase58(), feed_id: m.feedId,
    price: `${d.readBigInt64LE(73)}`, conf: `${d.readBigUInt64LE(81)}`, expo: d.readInt32LE(89), publish_time: Number(d.readBigInt64LE(93)),
    ...(account ? { account } : {}),
  };
}

function signFields(fields: ParsedFields): SignedPrice {
  signer ??= loadSigner();
  return { ...fields, signer: bs58.encode(signer.publicKey), signature: bs58.encode(nacl.sign.detached(encodePrice(fields), signer.secretKey)) };
}

export function signAccount(m: (typeof LIVE_MARKETS)[number], a: Account, account?: string): SignedPrice | null {
  const fields = parseAccount(m, a, account);
  return fields ? signFields(fields) : null;
}

/** Picks the freshest valid PriceUpdateV2 shard (highest publish_time) among all tracked accounts for `m`, then signs it. */
export function signFreshest(m: (typeof LIVE_MARKETS)[number], candidates: { key: string; account: Account }[]): SignedPrice | null {
  let best: ParsedFields | null = null;
  for (const c of candidates) {
    const parsed = parseAccount(m, c.account, c.key);
    if (parsed && (!best || parsed.publish_time > best.publish_time)) best = parsed;
  }
  return best ? signFields(best) : null;
}

let cache: { at: number; prices: Promise<SignedPrice[]> } | null = null;

/** The freshest valid mainnet Pyth price of every tradable market, signed. One RPC call per 1s however many visitors poll. */
export function signedPrices(): Promise<SignedPrice[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const plan = STANDARD_MARKETS.map((m) => ({ market: m, keys: marketPriceFeeds(m) }));
    const allKeys = plan.flatMap((p) => p.keys);
    const prices = readMainnet(allKeys).then((accounts) => {
      let offset = 0;
      return plan.flatMap(({ market, keys }) => {
        const candidates = keys.map((key, i) => ({ key, account: accounts[offset + i] ?? null }));
        offset += keys.length;
        return signFreshest(market, candidates) ?? [];
      });
    });
    const entry = { at: Date.now(), prices };
    cache = entry;
    prices.catch(() => { if (cache === entry) cache = null; });
  }
  return cache.prices;
}
