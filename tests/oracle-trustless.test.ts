/** Trustless prices, run in the real compiled program (LiteSVM). Price accounts are written byte-for-byte in the
 *  layouts of the Pyth receiver's PriceUpdateV2 and the MagicBlock oracle's PriceUpdateV3 (same as on devnet). */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata, TransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import BN from "bn.js";
import { AccountLayout } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import * as perp from "../lib/perp";
import { privacyInstructions } from "../lib/privacy/program";
import { lazerFeedAccount, MAGICBLOCK_ORACLE, PRICE_UPDATE_V2, PRICE_UPDATE_V3, PYTH_RECEIVER, pythFeedAccount } from "../lib/price-feeds";
import { MARKETS, qty, usd, type PositionRef } from "../lib/perp";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const [SOL, BTC] = MARKETS; // SOL has a Lazer id (6), BTC too (1)
const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
const px = privacyInstructions(program);
let svm: LiteSVM;
let admin: Keypair, alice: Keypair, bob: Keypair, liquidator: Keypair;
let nextId = 1;

const time = () => Number(svm.getClock().unixTimestamp);
type Feed = { price: number; conf?: number; expo?: number; age?: number; feedId?: string; full?: boolean; disc?: Buffer };
function feedData(f: Feed): Buffer {
  const d = Buffer.alloc(134);
  (f.disc ?? PRICE_UPDATE_V2).copy(d, 0);
  let o = 40;
  if (f.full === false) { d[o] = 0; d[o + 1] = 5; o += 2; } else { d[o] = 1; o += 1; }
  Buffer.from(f.feedId ?? SOL.feedId, "hex").copy(d, o); o += 32;
  const expo = f.expo ?? -8;
  d.writeBigInt64LE(BigInt(Math.round(f.price * 10 ** -expo)), o);
  d.writeBigUInt64LE(BigInt(Math.round((f.conf ?? 0) * 10 ** -expo)), o + 8);
  d.writeInt32LE(expo, o + 16);
  d.writeBigInt64LE(BigInt(time() - (f.age ?? 0)), o + 20);
  return d;
}
function put(key: PublicKey, owner: PublicKey, data: Buffer) {
  svm.setAccount({ address: address(key.toBase58()), data: new Uint8Array(data), executable: false, lamports: lamports(10_000_000n), programAddress: address(owner.toBase58()), space: BigInt(data.length) });
}
/** Sponsored Pyth push-oracle account of `m` (shard 0), owned by the Pyth receiver. */
const setPyth = (f: Feed, m = SOL, owner = PYTH_RECEIVER) => put(pythFeedAccount(m.feedId), owner, feedData({ feedId: m.feedId, ...f }));
/** MagicBlock Lazer account. The account's exponent field is written as +8, as on devnet: the program must ignore it. */
const setLazer = (f: Feed, id = SOL.lazerId!, owner = MAGICBLOCK_ORACLE) => {
  const d = feedData({ disc: PRICE_UPDATE_V3, feedId: "00".repeat(32), ...f });
  const expoAt = 8 + 32 + 1 + 32 + 16;
  d.writeInt32LE(8, expoAt);
  put(lazerFeedAccount(id), owner, d);
};

type Ixs = (Promise<TransactionInstruction> | TransactionInstruction)[];
async function send(ixs: Ixs, ...signers: Keypair[]): Promise<TransactionMetadata> {
  svm.expireBlockhash();
  const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: svm.latestBlockhash() as string });
  tx.add(...(await Promise.all(ixs)));
  tx.sign(...signers);
  const r = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as never);
  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") + r.err());
  return r;
}
const fails = (p: Promise<unknown>, code: string) => expect(p).rejects.toThrow(code);
const data = (k: PublicKey) => { const a = svm.getAccount(address(k.toBase58())); if (!a.exists) throw new Error("missing " + k.toBase58()); return Buffer.from(a.data); };
const traderOf = (w: Keypair) => program.coder.accounts.decode("trader", data(perp.traderPda(w.publicKey)));
const free = (w: Keypair) => traderOf(w).collateral.toNumber() / 1e6;
const marketOf = (m = SOL) => program.coder.accounts.decode("market", data(new PublicKey(m.address)));
async function quote(m = SOL, venue: "l1" | "er" | "any" = "l1") {
  const r = await send([ix.quotePrice(m.address, venue)], admin);
  const d = Buffer.from(r.returnData().data());
  return { price: Number(d.readBigUInt64LE(0)) / 1e10, conf: Number(d.readBigUInt64LE(8)) / 1e10 };
}
async function open(w: Keypair, long: boolean, size: number, margin: number, m = SOL): Promise<PositionRef> {
  const id = new BN(nextId++);
  await send([ix.open(w.publicKey, m, { id, long, size: qty(size), margin: usd(margin) })], w);
  return { address: perp.positionPda(w.publicKey, id).toBase58(), market: m.address };
}

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  [admin, alice, bob, liquidator] = Array.from({ length: 4 }, () => Keypair.generate());
  for (const k of [admin, alice, bob, liquidator]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  await send([ix.initProtocol(admin.publicKey, 60, 60), ix.setOracle(admin.publicKey, Keypair.generate().publicKey, 75)], admin);
  await send([ix.addMarket(admin.publicKey, SOL), ix.addMarket(admin.publicKey, BTC), ix.setLazerFeed(admin.publicKey, SOL)], admin);
  for (const w of [alice, bob, liquidator]) {
    await send([ix.initTrader(w.publicKey, w.publicKey), ix.createTokenAccount(w.publicKey), ix.faucet(w.publicKey), ix.deposit(w.publicKey, usd(1000)), ix.initErLedger(w.publicKey), ix.reserveEr(w.publicKey, SOL.address, usd(2000), usd(2000)), ix.reserveEr(w.publicKey, BTC.address, usd(2000), usd(2000))], w);
  }
  setPyth({ price: 100 });
  setPyth({ price: 50_000 }, BTC);
  setLazer({ price: 100 });
});

describe("Pyth receiver price (Standard, Solana)", () => {
  it("opens and closes a real market on the Pyth price, with no server signature anywhere", async () => {
    const p = await open(alice, true, 10, 100);
    setPyth({ price: 110 });
    await send([ix.close(alice.publicKey, p)], alice);
    // +100 profit, 1 open fee (0.1% of 1000) and 1.1 close fee
    expect(free(alice)).toBeCloseTo(1000 - 1 + 100 - 1.1, 4);
  });
  it("accepts up to 15 s old by default, rejects older and more than 10 s in the future (ER/Solana clock skew tolerance)", async () => {
    setPyth({ price: 100, age: 15 });
    await open(alice, true, 1, 10);
    setPyth({ price: 100, age: 16 });
    await fails(open(alice, true, 1, 10), "StalePrice");
    setPyth({ price: 100, age: -10 });
    await open(alice, true, 1, 10);
    setPyth({ price: 100, age: -11 });
    await fails(open(alice, true, 1, 10), "StalePrice");
  });
  it("only the admin sets a market's own age limit, within 5..=60 s; a longer one after the timelock", async () => {
    await fails(send([ix.setMaxPriceAge(alice.publicKey, SOL, 10)], alice), "ConstraintHasOne");
    await fails(send([ix.setMaxPriceAge(admin.publicKey, SOL, 4)], admin), "BadMarket");
    await fails(send([ix.setMaxPriceAge(admin.publicKey, SOL, 61)], admin), "BadMarket");
    await fails(send([ix.setMaxPriceAge(admin.publicKey, SOL, 40)], admin), "NeedsTimelock");
    await fails(send([ix.proposeChange(admin.publicKey, perp.adminChange.maxPriceAge(SOL.index, 61))], admin), "BadMarket");
    await send([ix.proposeChange(admin.publicKey, perp.adminChange.maxPriceAge(SOL.index, 40))], admin);
    { const c = svm.getClock(); c.unixTimestamp += BigInt(perp.ADMIN_DELAY); svm.setClock(c); }
    await send([ix.applyChange(admin.publicKey, perp.adminChange.maxPriceAge(SOL.index, 40))], admin);
    expect(marketOf(SOL).oracleCfg.maxAge).toBe(40);
    setPyth({ price: 100, age: 40 });
    await open(alice, true, 1, 10);
    setPyth({ price: 100, age: 41 });
    await fails(open(alice, true, 1, 10), "StalePrice");
    // Other markets keep the default.
    setPyth({ price: 50_000, age: 16 }, BTC);
    await fails(open(alice, true, 0.001, 10, BTC), "StalePrice");
  });
  it("a market's price never goes back in time: no picking an older valid update (audit #2)", async () => {
    setPyth({ price: 100, age: 2 });
    const p = await open(alice, true, 10, 100);
    expect(marketOf(SOL).oracleCfg.lastPublishTime.toNumber()).toBe(time() - 2);
    // A different, older (but still within 15 s) verified update would let the trader pick a better exit.
    setPyth({ price: 120, age: 10 });
    await fails(send([ix.close(alice.publicKey, p)], alice), "PriceWentBack");
    await fails(open(bob, true, 1, 10), "PriceWentBack");
    // Same or newer is fine.
    setPyth({ price: 101, age: 2 });
    await send([ix.close(alice.publicKey, p)], alice);
    setPyth({ price: 102, age: 0 });
    await open(bob, true, 1, 20);
    expect(marketOf(SOL).oracleCfg.lastPublishTime.toNumber()).toBe(time());
  });
  it("a liquidator cannot use an older price than the market has seen either", async () => {
    setPyth({ price: 100, age: 0 });
    const p = await open(alice, true, 10, 110);
    setPyth({ price: 90, age: 5 }); // older, and would make the position liquidatable
    await fails(send([ix.liquidate(liquidator.publicKey, p, alice.publicKey)], liquidator), "PriceWentBack");
  });
  it("rejects another feed's account (WrongFeed)", async () => {
    setPyth({ price: 100, feedId: BTC.feedId });
    await fails(open(alice, true, 1, 10), "WrongFeed");
  });
  it("rejects an account not owned by the Pyth receiver, even with perfect bytes (WrongFeedOwner)", async () => {
    setPyth({ price: 100 }, SOL, Keypair.generate().publicKey);
    await fails(open(alice, true, 1, 10), "WrongFeedOwner");
  });
  it("rejects a partially verified update (NotFullyVerified)", async () => {
    setPyth({ price: 100, full: false });
    await fails(open(alice, true, 1, 10), "NotFullyVerified");
  });
  it("rejects a confidence wider than 1% (PriceUncertain), and zero or negative prices", async () => {
    setPyth({ price: 100, conf: 1 });
    await open(alice, true, 1, 20);
    setPyth({ price: 100, conf: 1.01 });
    await fails(open(alice, true, 1, 10), "PriceUncertain");
    setPyth({ price: 0 });
    await fails(open(alice, true, 1, 10), "BadOracle");
    setPyth({ price: -5 });
    await fails(open(alice, true, 1, 10), "BadOracle");
  });
  it("rejects a wrong account type (a Lazer account passed on Solana)", async () => {
    put(pythFeedAccount(SOL.feedId), PYTH_RECEIVER, feedData({ price: 100, disc: PRICE_UPDATE_V3 }));
    await fails(open(alice, true, 1, 10), "BadOracle");
  });
  it("normalizes any exponent in [-18, 0] without overflow, and rejects the rest", async () => {
    setPyth({ price: 123.456, expo: -5 });
    expect((await quote()).price).toBeCloseTo(123.456, 8);
    setPyth({ price: 1.5, expo: -18 });
    expect((await quote()).price).toBe(1.5);
    setPyth({ price: 7, expo: 0 });
    expect((await quote()).price).toBe(7);
    // 9.2e18 * 10^10 does not fit a u64: an error, never a wrap-around
    put(pythFeedAccount(SOL.feedId), PYTH_RECEIVER, (() => { const d = feedData({ price: 1, expo: 0 }); d.writeBigInt64LE(9_000_000_000_000_000_000n, 73); return d; })());
    await fails(quote(), "BadOracle");
    setPyth({ price: 0.1, expo: -19 });
    await fails(quote(), "BadOracle");
    const pos = feedData({ price: 1, expo: 0 }); pos.writeInt32LE(2, 89);
    put(pythFeedAccount(SOL.feedId), PYTH_RECEIVER, pos);
    await fails(quote(), "BadOracle");
  });
  it("never accepts a server-signed price on a real market", async () => {
    // No price account at all: the Ed25519 path is not consulted for PythPull markets.
    svm.setAccount({ address: address(pythFeedAccount(SOL.feedId).toBase58()), data: new Uint8Array(), executable: false, lamports: lamports(0n), programAddress: address("11111111111111111111111111111111"), space: 0n });
    await fails(open(alice, true, 1, 10), "WrongFeedOwner");
  });
});

describe("MagicBlock Lazer price (Fast / Private, inside the ER)", () => {
  const erOpen = async (w: Keypair, size: number, margin: number, long = true) => {
    const id = new BN(nextId++);
    await send([ix.initPositionSlot(w.publicKey, id)], w);
    await send([ix.erOpen(w.publicKey, w.publicKey, SOL, { id, long, size: qty(size), margin: usd(margin) })], w);
    return { address: perp.positionPda(w.publicKey, id).toBase58(), market: SOL.address };
  };
  it("trades on the Lazer feed, using the market's exponent (the account's +8 is ignored)", async () => {
    setPyth({ price: 1 }); // a different (valid) Solana price must not be used in the ER
    const p = await erOpen(alice, 10, 100);
    expect(program.coder.accounts.decode("position", data(new PublicKey(p.address))).entryPrice.toNumber()).toBe(100e10);
    expect((await quote(SOL, "er")).price).toBe(100);
  });
  it("in the ER, a market with a Lazer feed refuses the Pyth account (no picking the older price)", async () => {
    put(lazerFeedAccount(SOL.lazerId!), PYTH_RECEIVER, data(pythFeedAccount(SOL.feedId)));
    await fails(erOpen(alice, 1, 10), "WrongFeedOwner");
  });
  it("rejects another Lazer feed's account (identity = PDA address)", async () => {
    setLazer({ price: 100 }, 1); // BTC's Lazer PDA passed for SOL
    const id = new BN(nextId++);
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    const i = await ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(1), margin: usd(10) });
    i.keys = i.keys.map((k) => (k.pubkey.equals(lazerFeedAccount(SOL.lazerId!)) ? { ...k, pubkey: lazerFeedAccount(1) } : k));
    await fails(send([i], alice), "WrongFeed");
  });
  it("rejects stale Lazer prices (10 s) and a fake owner", async () => {
    setLazer({ price: 100, age: 10 });
    await erOpen(alice, 1, 10);
    setLazer({ price: 100, age: 11 });
    await fails(erOpen(alice, 1, 10), "StalePrice");
    setLazer({ price: 100 }, SOL.lazerId!, Keypair.generate().publicKey);
    await fails(erOpen(alice, 1, 10), "WrongFeedOwner");
  });
  it("a market without a Lazer feed on chain uses the (ER-cloned) Pyth account in the ER", async () => {
    // BTC's Lazer feed was not set on chain in this test, so the program wants its Pyth receiver account.
    const id = new BN(nextId++);
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    const i = await ix.erOpen(alice.publicKey, alice.publicKey, BTC, { id, long: true, size: qty(0.001), margin: usd(10) });
    i.keys = i.keys.map((k) => (k.pubkey.equals(lazerFeedAccount(BTC.lazerId!)) ? { ...k, pubkey: pythFeedAccount(BTC.feedId) } : k));
    await send([i], alice);
  });
  it("a Lazer feed is set once by the admin, never on a SignedDemo market, and the source never changes", async () => {
    await fails(send([ix.setLazerFeed(admin.publicKey, SOL)], admin), "BadMarket");
    await fails(send([ix.setLazerFeed(alice.publicKey, BTC)], alice), "ConstraintHasOne");
    const demo = { ...MARKETS[2], oracle: "signed-demo" as const, index: 2 };
    await send([ix.addMarket(admin.publicKey, demo)], admin);
    await fails(send([ix.setLazerFeed(admin.publicKey, demo)], admin), "BadMarket");
    expect(marketOf(SOL).oracleCfg.kind).toBe(0);
    expect(marketOf(demo as never).oracleCfg.kind).toBe(1);
  });
});

describe("permissionless liquidation with trustless prices", () => {
  it("a third party liquidates on Solana and gets the fee; healthy positions are refused", async () => {
    const p = await open(alice, true, 10, 110);
    await fails(send([ix.liquidate(liquidator.publicKey, p, alice.publicKey)], liquidator), "Healthy");
    setPyth({ price: 90 });
    await send([ix.liquidate(liquidator.publicKey, p, alice.publicKey)], liquidator);
    expect(free(liquidator)).toBeCloseTo(1000 + 4.5, 4); // 0.5% of 900
  });
  it("er_liquidate on the Lazer price pays the fee to the liquidator's own Trader; is_liquidatable returns one bit", async () => {
    const id = new BN(nextId++);
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    await send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(10), margin: usd(110) })], alice);
    const p = { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address };
    const bit = async () => Buffer.from((await send([px.isLiquidatable(p)], bob)).returnData().data())[0];
    expect(await bit()).toBe(0);
    await fails(send([px.erLiquidate(liquidator.publicKey, alice.publicKey, p)], liquidator), "NotLiquidatable");
    setLazer({ price: 90 });
    expect(await bit()).toBe(1);
    await fails(send([px.erLiquidate(liquidator.publicKey, bob.publicKey, p)], liquidator), "NotLiquidatable");
    await send([px.erLiquidate(liquidator.publicKey, alice.publicKey, p)], liquidator);
    expect(free(liquidator)).toBeCloseTo(1000 + 4.5, 4);
    expect(await bit()).toBe(0);
    // Settle every session (each wallet reserved SOL and BTC), so all pools are back in the markets.
    await send([alice, bob, liquidator].flatMap((w) => [ix.settleErMarket(w.publicKey, SOL.address), ix.settleErMarket(w.publicKey, BTC.address)]), bob);
    const vault = Number(AccountLayout.decode(data(perp.VAULT)).amount);
    const sum = [alice, bob, liquidator].reduce((s, w) => s + traderOf(w).collateral.toNumber(), 0) + marketOf(SOL).pool.toNumber() + marketOf(BTC).pool.toNumber();
    expect(vault).toBe(sum);
  });
});
