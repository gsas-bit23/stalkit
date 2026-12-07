/** The price route, freshest-shard selection, client prefetch/cache helpers, and fast tx confirmation route. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { encodePrice, isFreshEnough, pickFreshCached, type SignedPrice } from "../lib/oracle";
import { marketPriceFeeds, MARKETS, ROLLUP_ONLY_MARKETS, STANDARD_MARKETS, type Market } from "../lib/perp";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({ db: async () => 0 }));
const key = Keypair.generate(), NOW = Math.floor(Date.now() / 1000);

function account(m: Market, o: { owner?: string; verified?: number; feed?: string; publishTime?: number; price?: bigint } = {}) {
  const d = Buffer.alloc(134);
  d.write("22f123639d7ef4cd", "hex");
  d[40] = o.verified ?? 1;
  d.write(o.feed ?? m.feedId, 41, "hex");
  d.writeBigInt64LE(o.price ?? 5627500000n, 73);
  d.writeBigUInt64LE(4800000n, 81);
  d.writeInt32LE(-8, 89);
  d.writeBigInt64LE(BigInt(o.publishTime ?? NOW), 93);
  return { owner: o.owner ?? "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ", data: [d.toString("base64"), "base64"] };
}

/** Flat list of (market, shardIndex, key) matching signedPrices() order. */
const slots = STANDARD_MARKETS.flatMap((m) => marketPriceFeeds(m).map((k, shard) => ({ m, shard, k })));
const slotRange = (m: Market) => {
  const start = slots.findIndex((s) => s.m.symbol === m.symbol);
  const count = marketPriceFeeds(m).length;
  return { start, count };
};

let upstream: ReturnType<typeof vi.fn>, accounts: (object | null)[];
const get = async (q = "") => {
  const r = await (await import("../app/api/oracle/price/route")).GET(new Request(`http://x/api/oracle/price${q}`));
  return { status: r.status, text: await r.text() };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("ORACLE_SIGNER_SECRET", bs58.encode(key.secretKey));
  vi.stubEnv("HELIUS_API_KEY", "test-helius-key");
  accounts = slots.map(({ m, shard }) => account(m, { publishTime: NOW - shard * 10 }));
  upstream = vi.fn(async () => Response.json({ result: { value: accounts } }));
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("signed price route", () => {
  it("signs the mainnet numbers for one market, by symbol or feed id", async () => {
    const p: SignedPrice = JSON.parse((await get("?symbol=SOL")).text);
    expect(p).toMatchObject({
      market: MARKETS[0].address, feed_id: MARKETS[0].feedId, price: "5627500000", conf: "4800000", expo: -8, publish_time: NOW,
      signer: key.publicKey.toBase58(), account: marketPriceFeeds(MARKETS[0])[0],
    });
    expect(nacl.sign.detached.verify(encodePrice(p), bs58.decode(p.signature), key.publicKey.toBytes())).toBe(true);
    expect(JSON.parse((await get(`?feed_id=0x${MARKETS[0].feedId}`)).text)).toEqual(p);
  });

  it("picks and signs the freshest valid shard among all tracked accounts for a market", async () => {
    const btc = STANDARD_MARKETS.find((m) => m.symbol === "BTC")!;
    const { start, count } = slotRange(btc);
    expect(count).toBeGreaterThanOrEqual(2);
    // Make shard 1 fresher than shard 0
    accounts[start] = account(btc, { publishTime: NOW - 40, price: 9000000000000n });
    accounts[start + 1] = account(btc, { publishTime: NOW - 2, price: 9123400000000n });
    const p: SignedPrice = JSON.parse((await get("?symbol=BTC")).text);
    expect(p.publish_time).toBe(NOW - 2);
    expect(p.price).toBe("9123400000000");
    expect(p.account).toBe(marketPriceFeeds(btc)[1]);
    expect(nacl.sign.detached.verify(encodePrice(p), bs58.decode(p.signature), key.publicKey.toBytes())).toBe(true);
  });

  it("skips invalid freshest shard and falls back to the next freshest valid shard", async () => {
    const eth = STANDARD_MARKETS.find((m) => m.symbol === "ETH")!;
    const { start } = slotRange(eth);
    // Shard 0 is newer but only partially verified (d[40] = 0); shard 1 is valid
    accounts[start] = account(eth, { publishTime: NOW, verified: 0, price: 399900000000n });
    accounts[start + 1] = account(eth, { publishTime: NOW - 15, verified: 1, price: 350000000000n });
    const p: SignedPrice = JSON.parse((await get("?symbol=ETH")).text);
    expect(p.publish_time).toBe(NOW - 15);
    expect(p.price).toBe("350000000000");
    expect(p.account).toBe(marketPriceFeeds(eth)[1]);
  });

  it("returns every live market from a single cached upstream call", async () => {
    const [a] = await Promise.all([get(), get(), get("?symbol=JUP")]);
    expect(JSON.parse(a.text).map((p: SignedPrice) => p.symbol)).toEqual(STANDARD_MARKETS.map((m) => m.symbol));
    // HYPE and RAY have stale mainnet Pyth accounts: never signed, they trade on MagicBlock's Lazer feed only.
    expect(ROLLUP_ONLY_MARKETS.map((m) => m.symbol).sort()).toEqual(["HYPE", "RAY"]);
    for (const m of ROLLUP_ONLY_MARKETS) expect(JSON.parse(a.text).some((p: SignedPrice) => p.symbol === m.symbol)).toBe(false);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("does not sign fake, partly verified, wrong-feed or missing accounts, or paused markets", async () => {
    const [a, b, c, d] = STANDARD_MARKETS;
    const setAll = (m: Market, val: object | null) => {
      const { start, count } = slotRange(m);
      for (let i = 0; i < count; i++) accounts[start + i] = val;
    };
    setAll(a, account(a, { owner: a.address }));
    setAll(b, account(b, { verified: 0 }));
    setAll(c, account(c, { feed: a.feedId }));
    setAll(d, null);
    for (const m of [a, b, c, d, ...MARKETS.filter((m) => m.paused)]) expect((await get(`?symbol=${m.symbol}`)).status).toBe(404);
  });

  it("never leaks a key, even when the upstream fails", async () => {
    const ok = await get();
    vi.resetModules();
    upstream.mockRejectedValue(new Error("https://mainnet.helius-rpc.com/?api-key=test-helius-key"));
    const bad = await get();
    expect(bad.status).toBe(502);
    for (const t of [ok.text, bad.text]) { expect(t).not.toContain("test-helius-key"); expect(t).not.toContain(bs58.encode(key.secretKey)); expect(t).not.toContain("helius"); }
  });
});

describe("client prefetch and cache helpers", () => {
  it("uses prefetched signed price when within maxAge - headroom, and rejects stale ones", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const base: SignedPrice = {
      symbol: "SOL", market: MARKETS[0].address, feed_id: MARKETS[0].feedId,
      price: "15000000000", conf: "10000000", expo: -8, publish_time: nowSec - 5,
      signer: key.publicKey.toBase58(), signature: "sig",
    };
    expect(isFreshEnough(base, 75, 10)).toBe(true);
    expect(pickFreshCached(base, 75, 10)).toBe(base);

    const stale = { ...base, publish_time: nowSec - 68 };
    expect(isFreshEnough(stale, 75, 10)).toBe(false);
    expect(pickFreshCached(stale, 75, 10)).toBeNull();
    expect(pickFreshCached(undefined, 75, 10)).toBeNull();
  });

  it("caches priority fee after prefetch so send needs no extra /api/fee round trip", async () => {
    const feeFetch = vi.fn(async () => Response.json({ mainnet: 4200 }));
    vi.stubGlobal("fetch", feeFetch);
    const fees = await import("../lib/fees");
    expect(fees.getCachedPriorityFee()).toBeNull();
    expect(await fees.prefetchPriorityFee("http://x")).toBe(4200);
    expect(fees.getCachedPriorityFee()).not.toBeNull();
    await fees.priorityFee("http://x");
    expect(feeFetch).toHaveBeenCalledTimes(1);
  });
});

describe("fast tx confirmation route", () => {
  const validSig = "5KVjGRc5t6LGrMwdXGMHT6LvgMqKTrKRwB62FpaGmKthxyi13P7Nzh8KX59tCWa7SJCtWY4izArGd6ChfjbEiPTT";

  it("rejects malformed signatures with 400", async () => {
    const { GET } = await import("../app/api/tx/confirm/route");
    const r = await GET(new Request("http://x/api/tx/confirm?sig=bad!"));
    expect(r.status).toBe(400);
  });

  it("returns confirmed immediately when getSignatureStatuses reports confirmed and leaks no key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result: { value: [{ confirmationStatus: "confirmed", err: null }] } })));
    const { GET } = await import("../app/api/tx/confirm/route");
    const r = await GET(new Request(`http://x/api/tx/confirm?sig=${validSig}`));
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ status: "confirmed" });
    expect(text).not.toContain("test-helius-key");
  });

  it("returns failed when getSignatureStatuses reports an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ result: { value: [{ confirmationStatus: "confirmed", err: { InstructionError: [1, { Custom: 6000 }] } }] } })));
    const { GET } = await import("../app/api/tx/confirm/route");
    const r = await GET(new Request(`http://x/api/tx/confirm?sig=${validSig}`));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "failed", err: { InstructionError: [1, { Custom: 6000 }] } });
  });
});
