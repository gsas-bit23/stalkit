/** The client-side mirror of the program's price checks (lib/price-feeds.ts). The UI uses it to decide whether a
 *  market is tradable in a mode before asking the wallet to sign; it must agree with oracle.rs. */
import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import {
  checkPrice, lazerFeedAccount, MAGICBLOCK_ORACLE, normalize, OracleError, PRICE_UPDATE_V2, PRICE_UPDATE_V3, priceFeedFor, PYTH_RECEIVER,
  pythFeedAccount, verifyFeed,
} from "../lib/price-feeds";
import { MARKETS } from "../lib/perp";

const [LISTED_SOL, BTC] = MARKETS;
// The program default (15 s) unless a test sets a market limit; devnet listings carry their own.
const SOL = { ...LISTED_SOL, maxPriceAge: undefined };
const NOW = 1_800_000_000;
function acct(o: { price: number; conf?: number; expo?: number; age?: number; feedId?: string; full?: boolean; disc?: Buffer }) {
  const d = Buffer.alloc(134);
  (o.disc ?? PRICE_UPDATE_V2).copy(d, 0);
  let i = 40;
  if (o.full === false) { d[i] = 0; d[i + 1] = 3; i += 2; } else { d[i] = 1; i += 1; }
  Buffer.from(o.feedId ?? SOL.feedId, "hex").copy(d, i); i += 32;
  const expo = o.expo ?? -8;
  d.writeBigInt64LE(BigInt(Math.round(o.price * 10 ** -expo)), i);
  d.writeBigUInt64LE(BigInt(Math.round((o.conf ?? 0) * 10 ** -expo)), i + 8);
  d.writeInt32LE(expo, i + 16);
  d.writeBigInt64LE(BigInt(NOW - (o.age ?? 0)), i + 20);
  return d;
}
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof OracleError ? e.code : String(e); } };
const pyth = (o: Parameters<typeof acct>[0], owner = PYTH_RECEIVER) => code(() => verifyFeed(SOL, pythFeedAccount(SOL.feedId), { owner, data: acct(o) }, NOW, "l1"));

describe("trustless price checks (client mirror of oracle.rs)", () => {
  it("accepts a fresh, fully verified, tight Pyth price", () => {
    const r = verifyFeed(SOL, pythFeedAccount(SOL.feedId), { owner: PYTH_RECEIVER, data: acct({ price: 59.37, conf: 0.03 }) }, NOW, "l1");
    expect(Number(r.price) / 1e10).toBeCloseTo(59.37, 8);
    expect(r.source).toBe("pyth-receiver");
  });
  it("stale rejection: 15 s ok, 16 s stale, > 10 s in the future stale; a market's own limit wins", () => {
    expect(pyth({ price: 1, age: 15 })).toBe("ok");
    expect(pyth({ price: 1, age: 16 })).toBe("StalePrice");
    const slow = { ...SOL, maxPriceAge: 40 };
    expect(code(() => verifyFeed(slow, pythFeedAccount(SOL.feedId), { owner: PYTH_RECEIVER, data: acct({ price: 1, age: 40 }) }, NOW, "l1"))).toBe("ok");
    expect(code(() => verifyFeed(slow, pythFeedAccount(SOL.feedId), { owner: PYTH_RECEIVER, data: acct({ price: 1, age: 41 }) }, NOW, "l1"))).toBe("StalePrice");
    expect(pyth({ price: 1, age: -10 })).toBe("ok");
    expect(pyth({ price: 1, age: -11 })).toBe("StalePrice");
  });
  it("wrong feed id", () => expect(pyth({ price: 1, feedId: BTC.feedId })).toBe("WrongFeed"));
  it("wrong owner", () => expect(pyth({ price: 1 }, Keypair.generate().publicKey)).toBe("WrongFeedOwner"));
  it("wide confidence (> 1%)", () => {
    expect(pyth({ price: 100, conf: 1 })).toBe("ok");
    expect(pyth({ price: 100, conf: 1.01 })).toBe("PriceUncertain");
  });
  it("non-Full verification", () => expect(pyth({ price: 1, full: false })).toBe("NotFullyVerified"));
  it("zero / negative price and wrong account type", () => {
    expect(pyth({ price: 0 })).toBe("BadOracle");
    expect(pyth({ price: -1 })).toBe("BadOracle");
    expect(pyth({ price: 1, disc: PRICE_UPDATE_V3 })).toBe("BadOracle");
  });
  it("exponent normalization: exact for [-18, 0], errors (no overflow) outside or when too big", () => {
    expect(normalize(123456n, -5)).toBe(12_345_600_000n); // 1.23456 -> 10 decimals
    expect(normalize(15n * 10n ** 17n, -18)).toBe(15_000_000_000n);
    expect(normalize(7n, 0)).toBe(70_000_000_000n);
    expect(normalize(1n, -18)).toBe(0n); // below 10^-10: rounds to 0, which checkPrice then rejects
    expect(code(() => checkPrice(1n, 0n, -18, NOW, NOW, 60))).toBe("BadOracle");
    expect(code(() => normalize(9_000_000_000_000_000_000n, 0))).toBe("BadOracle");
    expect(code(() => normalize(1n, -19))).toBe("BadOracle");
    expect(code(() => normalize(1n, 1))).toBe("BadOracle");
  });
  it("Lazer (ER): identity = PDA address, owner = MagicBlock oracle, exponent from the market, 10 s", () => {
    const d = acct({ price: 59.4, disc: PRICE_UPDATE_V3, feedId: "00".repeat(32) });
    d.writeInt32LE(8, 89); // the on-chain exponent field is wrong (+8); it must be ignored
    const key = lazerFeedAccount(SOL.lazerId!);
    expect(Number(verifyFeed(SOL, key, { owner: MAGICBLOCK_ORACLE, data: d }, NOW, "er").price) / 1e10).toBeCloseTo(59.4, 8);
    expect(code(() => verifyFeed(SOL, lazerFeedAccount(1), { owner: MAGICBLOCK_ORACLE, data: d }, NOW, "er"))).toBe("WrongFeed");
    expect(code(() => verifyFeed(SOL, key, { owner: PYTH_RECEIVER, data: d }, NOW, "er"))).toBe("WrongFeedOwner");
    expect(code(() => verifyFeed(SOL, key, { owner: MAGICBLOCK_ORACLE, data: d }, NOW + 11, "er"))).toBe("StalePrice");
  });
  it("picks the account per venue", () => {
    expect(priceFeedFor(SOL, "l1").toBase58()).toBe("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"); // Pyth sponsored, shard 0
    expect(priceFeedFor(SOL, "er").toBase58()).toBe("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"); // MagicBlock SOL/USD
    const jitosol = MARKETS.find((m) => m.symbol === "JITOSOL")!;
    expect(priceFeedFor(jitosol, "er").equals(pythFeedAccount(jitosol.feedId))).toBe(true); // no Lazer feed: ER clone of the Pyth account
  });
});
