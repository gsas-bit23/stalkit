import "server-only";
import { existsSync, readFileSync } from "node:fs";
import bs58 from "bs58";
import { PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { encodePrice, type SignedPrice } from "../oracle";
import { LIVE_MARKETS } from "../perp";
import { ApiError } from "./auth";

const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const DISCRIMINATOR = "22f123639d7ef4cd"; // sha256("account:PriceUpdateV2")[..8]
const CACHE_MS = 1500;

/** Base58 or a Solana keypair JSON array. Locally the file outside the repo is used. */
function loadSigner() {
  const file = "../solperp-notes/secrets/oracle-signer.json";
  const s = process.env.ORACLE_SIGNER_SECRET?.trim() || (process.env.VERCEL || !existsSync(/*turbopackIgnore: true*/ file) ? "" : readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
  if (!s) throw new Error("ORACLE_SIGNER_SECRET is not set");
  return nacl.sign.keyPair.fromSecretKey(s.startsWith("[") ? Uint8Array.from(JSON.parse(s)) : bs58.decode(s));
}
let signer: nacl.SignKeyPair | undefined;

type Account = { owner: string; data: [string, string] } | null;

/** Read-only, and only these accounts. Errors never carry the URL, which holds the key. */
async function readMainnet(keys: string[]): Promise<Account[]> {
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(6_000), cache: "no-store",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [keys, { encoding: "base64", commitment: "confirmed" }] }),
  }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!j?.result) throw new ApiError(502, "Mainnet prices are not available right now");
  return j.result.value;
}

/** Same checks as Pyth's own SDK: owner, account type, full Wormhole verification, feed id. */
export function signAccount(m: (typeof LIVE_MARKETS)[number], a: Account): SignedPrice | null {
  const d = Buffer.from(a?.data[0] ?? "", "base64");
  if (a?.owner !== PYTH_RECEIVER || d.length < 101 || d.toString("hex", 0, 8) !== DISCRIMINATOR || d[40] !== 1 || d.toString("hex", 41, 73) !== m.feedId) return null;
  const fields = {
    symbol: m.symbol, market: new PublicKey(m.address).toBase58(), feed_id: m.feedId,
    price: `${d.readBigInt64LE(73)}`, conf: `${d.readBigUInt64LE(81)}`, expo: d.readInt32LE(89), publish_time: Number(d.readBigInt64LE(93)),
  };
  signer ??= loadSigner();
  return { ...fields, signer: bs58.encode(signer.publicKey), signature: bs58.encode(nacl.sign.detached(encodePrice(fields), signer.secretKey)) };
}

let cache: { at: number; prices: Promise<SignedPrice[]> } | null = null;

/** The latest mainnet Pyth price of every tradable market, signed. One RPC call per 1.5s however many visitors poll. */
export function signedPrices(): Promise<SignedPrice[]> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const prices = readMainnet(LIVE_MARKETS.map((m) => m.priceFeed)).then((a) => LIVE_MARKETS.flatMap((m, i) => signAccount(m, a[i]) ?? []));
    const entry = { at: Date.now(), prices };
    cache = entry;
    prices.catch(() => { if (cache === entry) cache = null; });
  }
  return cache.prices;
}
