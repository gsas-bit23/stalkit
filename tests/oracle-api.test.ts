/** The price route: reads mainnet Pyth accounts (stubbed here), signs them, never leaks a key. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { encodePrice, type SignedPrice } from "../lib/oracle";
import { LIVE_MARKETS, MARKETS, type Market } from "../lib/perp";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({ sql: async () => [] }));
const key = Keypair.generate(), NOW = Math.floor(Date.now() / 1000);

function account(m: Market, o: { owner?: string; verified?: number; feed?: string } = {}) {
  const d = Buffer.alloc(134);
  d.write("22f123639d7ef4cd", "hex");
  d[40] = o.verified ?? 1;
  d.write(o.feed ?? m.feedId, 41, "hex");
  d.writeBigInt64LE(5627500000n, 73); d.writeBigUInt64LE(4800000n, 81); d.writeInt32LE(-8, 89); d.writeBigInt64LE(BigInt(NOW), 93);
  return { owner: o.owner ?? "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ", data: [d.toString("base64"), "base64"] };
}
let upstream: ReturnType<typeof vi.fn>, accounts: (object | null)[];
const get = async (q = "") => {
  const r = await (await import("../app/api/oracle/price/route")).GET(new Request(`http://x/api/oracle/price${q}`));
  return { status: r.status, text: await r.text() };
};
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("ORACLE_SIGNER_SECRET", bs58.encode(key.secretKey));
  vi.stubEnv("HELIUS_API_KEY", "test-helius-key");
  accounts = LIVE_MARKETS.map((m) => account(m));
  upstream = vi.fn(async () => Response.json({ result: { value: accounts } }));
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("signed price route", () => {
  it("signs the mainnet numbers for one market, by symbol or feed id", async () => {
    const p: SignedPrice = JSON.parse((await get("?symbol=SOL")).text);
    expect(p).toMatchObject({ market: MARKETS[0].address, feed_id: MARKETS[0].feedId, price: "5627500000", conf: "4800000", expo: -8, publish_time: NOW, signer: key.publicKey.toBase58() });
    expect(nacl.sign.detached.verify(encodePrice(p), bs58.decode(p.signature), key.publicKey.toBytes())).toBe(true);
    expect(JSON.parse((await get(`?feed_id=0x${MARKETS[0].feedId}`)).text)).toEqual(p);
  });
  it("returns every live market from a single cached upstream call", async () => {
    const [a] = await Promise.all([get(), get(), get("?symbol=JUP")]);
    expect(JSON.parse(a.text).map((p: SignedPrice) => p.symbol)).toEqual(LIVE_MARKETS.map((m) => m.symbol));
    expect(upstream).toHaveBeenCalledTimes(1);
  });
  it("does not sign fake, partly verified, wrong-feed or missing accounts, or paused markets", async () => {
    const [a, b, c, d] = LIVE_MARKETS;
    accounts.splice(0, 4, account(a, { owner: a.address }), account(b, { verified: 0 }), account(c, { feed: a.feedId }), null);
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
