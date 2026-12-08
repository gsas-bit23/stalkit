/** Runs the real compiled program in LiteSVM. Prices are signed and carried exactly as on devnet. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import BN from "bn.js";
import { AccountLayout } from "@solana/spl-token";
import { Connection, Ed25519Program, Keypair, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import * as perp from "../lib/perp";
import { DEFAULT_MAX_AGE as MAX_PRICE_AGE, encodePrice, priceInstruction, type SignedPrice } from "../lib/oracle";
import { MARKETS, px, qty, usd, type Market, type PositionRef } from "../lib/perp";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const [SOL, BTC] = MARKETS;
const DELAY = 60;

const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
// These suites exercise the server-signed price path, which the program now only accepts for SignedDemo
// markets (the PRIVTEST liquidation demo). Trustless Pyth / Lazer prices are tested in tests/oracle-trustless.test.ts.
const addMarketAs = ix.addMarket;
ix.addMarket = (admin, m) => addMarketAs(admin, { ...m, oracle: m.oracle ?? "signed-demo" });
let svm: LiteSVM;
let signer: Keypair, admin: Keypair, alice: Keypair, bob: Keypair, backup: Keypair;
let nextId = 1;

const time = () => Number(svm.getClock().unixTimestamp);
function warp(secs: number) {
  const c = svm.getClock();
  c.unixTimestamp = c.unixTimestamp + BigInt(secs);
  svm.setClock(c);
}
/** The oracle's latest price per market address. `send` adds it to every transaction that uses it. */
let latest: Record<string, SignedPrice> = {};
type Opts = { conf?: number; age?: number; by?: Keypair; market?: Market; signedFor?: string; feed?: string };
function signPrice(price: number, o: Opts = {}): SignedPrice {
  const m = o.market ?? SOL, by = o.by ?? signer;
  const f = { market: o.signedFor ?? m.address, feed_id: o.feed ?? m.feedId, price: `${Math.round(price * 1e8)}`, conf: `${Math.round((o.conf ?? 0) * 1e8)}`, expo: -8, publish_time: time() - (o.age ?? 0) };
  return { ...f, symbol: m.symbol, signer: by.publicKey.toBase58(), signature: bs58.encode(nacl.sign.detached(encodePrice(f), by.secretKey)) };
}
const setPrice = (price: number, o: Opts = {}) => { latest[(o.market ?? SOL).address] = signPrice(price, o); };

type Ixs = (Promise<TransactionInstruction> | TransactionInstruction)[];
/** Sends exactly these instructions. */
async function sendRaw(ixs: Ixs, ...signers: Keypair[]) {
  svm.expireBlockhash();
  const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: svm.latestBlockhash() as string });
  tx.add(...(await Promise.all(ixs)));
  tx.sign(...signers);
  const r = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as never);
  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") + r.err());
}
async function send(ixs: Ixs, ...signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const keys = all.filter((i) => i.keys.some((k) => k.pubkey.equals(SYSVAR_INSTRUCTIONS_PUBKEY))).flatMap((i) => i.keys.map((k) => k.pubkey.toBase58()));
  return sendRaw([...new Set(keys)].flatMap((k) => (latest[k] ? [priceInstruction(latest[k])] : [])).concat(all), ...signers);
}
const fails = (p: Promise<unknown>, code: string) => expect(p).rejects.toThrow(code);
function data(k: PublicKey) {
  const a = svm.getAccount(address(k.toBase58()));
  return a.exists && a.data.length ? Buffer.from(a.data) : null;
}
const traderOf = (w: Keypair) => program.coder.accounts.decode("trader", data(perp.traderPda(w.publicKey))!);
const positionOf = (p: PositionRef) => program.coder.accounts.decode("position", data(new PublicKey(p.address))!);
const market = (m = SOL) => program.coder.accounts.decode("market", data(new PublicKey(m.address))!);
const protocol = () => program.coder.accounts.decode("protocol", data(perp.PROTOCOL)!);
const free = (w: Keypair) => traderOf(w).collateral.toNumber() / 1e6;

async function fund(w: Keypair) {
  await send([ix.initTrader(w.publicKey, w.publicKey), ix.createTokenAccount(w.publicKey), ix.faucet(w.publicKey), ix.deposit(w.publicKey, usd(1000))], w);
}
async function open(w: Keypair, long: boolean, size: number, margin: number, m = SOL): Promise<PositionRef> {
  const id = new BN(nextId++);
  await send([ix.open(w.publicKey, m, { id, long, size: qty(size), margin: usd(margin) })], w);
  return { address: perp.positionPda(w.publicKey, id).toBase58(), market: m.address };
}
/** The vault must always hold exactly what the ledger says (ER session pools included until settled). */
function checkSolvent(wallets: Keypair[], positions: PositionRef[] = []) {
  const vault = Number(AccountLayout.decode(data(perp.VAULT)!).amount);
  const sessions = (w: Keypair) => {
    const d = data(perp.erLedgerPda(w.publicKey));
    if (!d) return 0;
    const l = program.coder.accounts.decode("erLedger", d);
    return l.deltas.reduce((t: number, x: { reservedPool: BN; poolDelta: BN }) => t + x.reservedPool.toNumber() + x.poolDelta.toNumber(), 0);
  };
  const sum = wallets.reduce((s, w) => s + traderOf(w).collateral.toNumber() + sessions(w), 0)
    + positions.reduce((s, p) => s + positionOf(p).margin.toNumber(), 0) + [SOL, BTC].reduce((s, m) => s + market(m).pool.toNumber(), 0);
  expect(vault).toBe(sum);
}

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  latest = {};
  [signer, admin, alice, bob, backup] = Array.from({ length: 5 }, () => Keypair.generate());
  for (const k of [admin, alice, bob, backup]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  setPrice(100);
  setPrice(50_000, { market: BTC });
  await send([ix.initProtocol(admin.publicKey, DELAY, DELAY), ix.setOracle(admin.publicKey, signer.publicKey, MAX_PRICE_AGE)], admin);
  await send([ix.addMarket(admin.publicKey, SOL), ix.addMarket(admin.publicKey, BTC)], admin);
  await fund(alice);
  await fund(bob);
});

describe("collateral", () => {
  it("faucet + deposit, with a per-wallet cooldown", async () => {
    expect(free(alice)).toBe(1000);
    await fails(send([ix.faucet(alice.publicKey)], alice), "FaucetCooldown");
    warp(601);
    await send([ix.faucet(alice.publicKey)], alice);
    checkSolvent([alice, bob]);
  });
  it("withdraws instantly when there is no backup, never more than free collateral", async () => {
    await fails(send([ix.withdraw(alice.publicKey, usd(1001))], alice), "BadAmount");
    await send([ix.withdraw(alice.publicKey, usd(400))], alice);
    expect(free(alice)).toBe(600);
    checkSolvent([alice, bob]);
  });
});

describe("trading", () => {
  it("long: profit when price rises, minus fees", async () => {
    const p = await open(alice, true, 10, 200); // $1000 notional, 5x
    expect(free(alice)).toBe(799); // 200 margin + 1 fee
    setPrice(110);
    await send([ix.close(alice.publicKey, p)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 1 + 100 - 1.1, 5);
    expect(data(new PublicKey(p.address))).toBeNull();
    expect(market().oiLong.toNumber()).toBe(0);
    checkSolvent([alice, bob]);
  });
  it("short: profit when price falls, loss when it rises", async () => {
    const win = await open(alice, false, 10, 200);
    setPrice(90);
    await send([ix.close(alice.publicKey, win)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 1 + 100 - 0.9, 5);
    const lose = await open(bob, false, 10, 200);
    setPrice(99);
    await send([ix.close(bob.publicKey, lose)], bob);
    expect(free(bob)).toBeCloseTo(1000 - 0.9 - 90 - 0.99, 5);
    checkSolvent([alice, bob]);
  });
  it("enforces 10x leverage and the slippage limit", async () => {
    await fails(open(alice, true, 10.1, 100), "TooMuchLeverage");
    await fails(send([ix.open(alice.publicKey, SOL, { id: new BN(999), long: true, size: qty(1), margin: usd(50), limit: px(99) })], alice), "Slippage");
  });
  it("adds and removes margin within the leverage cap", async () => {
    const p = await open(alice, true, 10, 200);
    await send([ix.addMargin(alice.publicKey, p, usd(50))], alice);
    expect(positionOf(p).margin.toNumber()).toBe(250e6);
    await send([ix.removeMargin(alice.publicKey, p, usd(150))], alice);
    await fails(send([ix.removeMargin(alice.publicKey, p, usd(1))], alice), "TooMuchLeverage");
    await fails(send([ix.close(bob.publicKey, p)], bob), "ConstraintHasOne");
    checkSolvent([alice, bob], [p]);
  });
  it("liquidates only unhealthy positions and pays the liquidator", async () => {
    const p = await open(alice, true, 10, 100); // 10x
    await fails(send([ix.liquidate(bob.publicKey, p, alice.publicKey)], bob), "Healthy");
    setPrice(94); // equity 40 < 47
    await send([ix.liquidate(bob.publicKey, p, alice.publicKey)], bob);
    expect(free(bob)).toBeCloseTo(1000 + 4.7, 5);
    expect(free(alice)).toBeCloseTo(899 + 100 - 60 - 4.7, 5);
    checkSolvent([alice, bob]);
  });
});

describe("partial close", () => {
  it("closes part at the current price with its share of the margin; the rest keeps its entry", async () => {
    const p = await open(alice, true, 10, 200); // $1000 at $100
    setPrice(110);
    await send([ix.reduce(alice.publicKey, p, qty(4))], alice);
    // part: $80 margin + $40 profit - 0.1% of $440
    expect(free(alice)).toBeCloseTo(799 + 80 + 40 - 0.44, 5);
    const rest = positionOf(p);
    expect(rest.size.toNumber()).toBe(6e9);
    expect(rest.margin.toNumber()).toBe(120e6);
    expect(rest.entryPrice.toString()).toBe(px(100).toString());
    expect(market().oiLong.toNumber()).toBe(600e6);
    checkSolvent([alice, bob], [p]);
    // Closing the rest ends where one full close would have
    await send([ix.close(alice.publicKey, p)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 1 + 100 - 1.1, 5);
    expect(market().oiLong.toNumber()).toBe(0);
    checkSolvent([alice, bob]);
  });
  it("refuses empty, whole or too-small remainders, pending transfers and other owners", async () => {
    const p = await open(alice, true, 10, 200);
    await fails(send([ix.reduce(alice.publicKey, p, qty(0))], alice), "BadAmount");
    await fails(send([ix.reduce(alice.publicKey, p, qty(10))], alice), "BadAmount"); // use close
    await fails(send([ix.reduce(alice.publicKey, p, qty(9.96))], alice), "BadAmount"); // $0.80 margin left
    await fails(send([ix.reduce(bob.publicKey, p, qty(1))], bob), "ConstraintHasOne");
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice);
    await fails(send([ix.reduce(alice.publicKey, p, qty(1))], alice), "TransferPending");
  });
  it("a losing part takes its loss and its share of the borrow fee", async () => {
    const p = await open(alice, false, 10, 200); // short $1000
    warp(100 * 3600); // whole fee $1
    setPrice(105);
    await send([ix.reduce(alice.publicKey, p, qty(5))], alice);
    // half: $100 margin - $25 loss - $0.50 borrow - 0.1% of $525
    expect(free(alice)).toBeCloseTo(799 + 100 - 25 - 0.5 - 0.525, 5);
    checkSolvent([alice, bob], [p]);
  });
});

describe("borrow fee", () => {
  const HOUR = 3600;
  it("charges 0.001% of entry notional an hour on close and pays it to the pool", async () => {
    const p = await open(alice, true, 10, 200); // $1000 notional
    const pool0 = market().pool.toNumber();
    warp(100 * HOUR); // 0.1% = $1
    setPrice(100);
    await send([ix.close(alice.publicKey, p)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 1 - 1 - 1, 5); // open fee, borrow fee, close fee
    expect(market().pool.toNumber() - pool0).toBe(2_000_000); // borrow fee + close fee
    checkSolvent([alice, bob]);
  });
  it("counts in health: a flat position becomes liquidatable once the fee eats its margin", async () => {
    const p = await open(alice, true, 10, 100); // 10x, maintenance $50 at $100
    warp(4999 * HOUR); // fee $49.99, equity $50.01
    setPrice(100);
    await fails(send([ix.liquidate(bob.publicKey, p, alice.publicKey)], bob), "Healthy");
    warp(2 * HOUR); // fee $50.01, equity $49.99
    setPrice(100);
    await send([ix.liquidate(bob.publicKey, p, alice.publicKey)], bob);
    expect(free(bob)).toBeCloseTo(1000 + 5, 5); // 0.5% of $1000
    expect(free(alice)).toBeCloseTo(899 + 100 - 50.01 - 5, 5);
    checkSolvent([alice, bob]);
  });
  it("blocks removing margin the fee has already used", async () => {
    const p = await open(alice, true, 10, 200);
    await send([ix.removeMargin(alice.publicKey, p, usd(100))], alice); // exactly 10x
    await send([ix.addMargin(alice.publicKey, p, usd(10))], alice);
    warp(500 * HOUR); // fee $5
    setPrice(100);
    await fails(send([ix.removeMargin(alice.publicKey, p, usd(6))], alice), "TooMuchLeverage");
    await send([ix.removeMargin(alice.publicKey, p, usd(5))], alice);
    checkSolvent([alice, bob], [p]);
  });
  it("positions opened before the fee started pay only from its start", async () => {
    const c = svm.getClock(); c.unixTimestamp = BigInt(1_796_688_000 - 10 * HOUR); svm.setClock(c);
    setPrice(100);
    const p = await open(alice, true, 10, 200);
    warp(10 * HOUR + 100 * HOUR); // 100 hours after the start
    setPrice(100);
    await send([ix.close(alice.publicKey, p)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 1 - 1 - 1, 5);
  });
});

describe("oracle", () => {
  const order = (id = nextId++) => ix.open(alice.publicKey, SOL, { id: new BN(id), long: true, size: qty(1), margin: usd(50) });
  const openWith = (p: SignedPrice) => sendRaw([priceInstruction(p), order()], alice);

  it("signs exactly the documented 109 bytes", () => {
    const d = encodePrice({ market: SOL.address, feed_id: SOL.feedId, price: "5627500000", conf: "4800000", expo: -8, publish_time: 1_800_000_000 });
    expect(d.length).toBe(109);
    expect(d.toString("ascii", 0, 17)).toBe("stalkit-devnet-v1");
    expect(new PublicKey(d.subarray(17, 49)).toBase58()).toBe(SOL.address);
    expect(d.toString("hex", 49, 81)).toBe(SOL.feedId);
    expect([d.readBigInt64LE(81), d.readBigUInt64LE(89), d.readInt32LE(97), d.readBigInt64LE(101)]).toEqual([5627500000n, 4800000n, -8, 1_800_000_000n]);
  });
  it("accepts a price up to the age limit, and rejects older ones and far-future ones", async () => {
    await openWith(signPrice(100, { age: MAX_PRICE_AGE }));
    await openWith(signPrice(100, { age: -10 })); // devnet clock a little behind
    await fails(openWith(signPrice(100, { age: MAX_PRICE_AGE + 1 })), "StalePrice");
    // Only 10 s of future tolerance, not the whole age window (audit #2).
    await fails(openWith(signPrice(100, { age: -11 })), "StalePrice");
  });
  it("rejects a missing price, and one from any other signer", async () => {
    await fails(sendRaw([order()], alice), "BadOracle");
    await fails(openWith(signPrice(100, { by: alice })), "BadOracle");
    await fails(openWith(signPrice(100, { by: admin })), "BadOracle");
  });
  it("rejects a price signed for another feed or another market", async () => {
    await fails(openWith(signPrice(100, { feed: BTC.feedId })), "BadOracle");
    await fails(openWith(signPrice(100, { signedFor: BTC.address })), "BadOracle");
    await fails(openWith(signPrice(100, { market: BTC })), "BadOracle");
  });
  it("rejects a tampered price, even in a transaction that also has a good one", async () => {
    const good = signPrice(100), bad = { ...good, price: "1" };
    await expect(openWith(bad)).rejects.toThrow();
    await expect(sendRaw([priceInstruction(good), priceInstruction(bad), order()], alice)).rejects.toThrow();
    await openWith(good);
  });
  it("rejects an Ed25519 instruction that verifies other bytes than the ones we read", async () => {
    // Alice signs a message of her own in a second instruction and points the first one's offsets at it,
    // leaving a fake price with the oracle's key in the place where the program looks.
    const own = Ed25519Program.createInstructionWithPrivateKey({ privateKey: alice.secretKey, message: Buffer.alloc(109, 7) });
    const fake = priceInstruction({ ...signPrice(100), price: "100000000" });
    for (const at of [4, 8, 14]) fake.data.writeUInt16LE(1, at);
    await fails(sendRaw([fake, own, order()], alice), "BadOracle");
  });
  it("keeps the confidence limit", () => fails(openWith(signPrice(100, { conf: 1.5 })), "PriceUncertain"));
  it("every instruction that reads a price refuses to run without one", async () => {
    const p = await open(alice, true, 5, 100);
    await fails(sendRaw([ix.close(alice.publicKey, p)], alice), "BadOracle");
    await fails(sendRaw([ix.removeMargin(alice.publicKey, p, usd(1))], alice), "BadOracle");
    await fails(sendRaw([ix.liquidate(bob.publicKey, p, alice.publicKey)], bob), "BadOracle");
    await fails(sendRaw([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice), "BadOracle");
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice);
    warp(DELAY);
    await fails(sendRaw([ix.acceptTransfer(bob.publicKey, p)], bob), "BadOracle");
    await sendRaw([ix.addMargin(alice.publicKey, p, usd(1))], alice); // never needed a price
  });
  it("only the admin rotates the signer, and the old key stops working at once", async () => {
    await fails(send([ix.setOracle(alice.publicKey, alice.publicKey, 30)], alice), "ConstraintHasOne");
    await fails(send([ix.setOracle(admin.publicKey, signer.publicKey, 121)], admin), "BadAmount");
    const old = signPrice(100), next = Keypair.generate();
    await send([ix.setOracle(admin.publicKey, next.publicKey, 60)], admin);
    await fails(openWith(old), "BadOracle");
    await openWith(signPrice(100, { by: next, age: 60 }));
  });
  it("applies the confidence interval against the trader", async () => {
    setPrice(100, { conf: 0.5 });
    expect(positionOf(await open(alice, true, 1, 50)).entryPrice.toNumber()).toBe(100.5e10);
    expect(positionOf(await open(alice, false, 1, 50)).entryPrice.toNumber()).toBe(99.5e10);
  });
});

describe("several markets", () => {
  it("each market uses its own price, pool and open interest", async () => {
    const s = await open(alice, true, 5, 100), b = await open(alice, true, 0.01, 100, BTC);
    expect(positionOf(b).entryPrice.toNumber()).toBe(50_000e10);
    setPrice(55_000, { market: BTC });
    await send([ix.close(alice.publicKey, b)], alice);
    expect(free(alice)).toBeCloseTo(1000 - 100.5 - 0.5 + 50 - 0.55, 5);
    expect(market(BTC).pool.toNumber()).toBe((BTC.oiCap + 0.5 - 50 + 0.55) * 1e6);
    expect(market(SOL).pool.toNumber()).toBe((SOL.oiCap + 0.5) * 1e6);
    expect(market(SOL).oiLong.toNumber()).toBe(500e6);
    expect(market(BTC).oiLong.toNumber()).toBe(0);
    checkSolvent([alice, bob], [s]);
  });
  it("a position cannot be closed, liquidated or moved against another market's price", async () => {
    const b = await open(alice, true, 0.01, 100, BTC), asSol = { ...b, market: SOL.address };
    await fails(send([ix.close(alice.publicKey, asSol)], alice), "ConstraintHasOne");
    await fails(send([ix.removeMargin(alice.publicKey, asSol, usd(1))], alice), "ConstraintHasOne");
    await fails(send([ix.liquidate(bob.publicKey, asSol, alice.publicKey)], bob), "ConstraintHasOne");
    await fails(send([ix.proposeTransfer(alice.publicKey, asSol, bob.publicKey)], alice), "ConstraintHasOne");
    // the right market with only another market's price
    await fails(sendRaw([priceInstruction(latest[SOL.address]), ix.close(alice.publicKey, b)], alice), "BadOracle");
  });
  it("sends, accepts, liquidates and rescues positions on a second market", async () => {
    const a = await open(alice, true, 0.01, 100, BTC), b = await open(alice, false, 0.01, 100, BTC), s = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, a, bob.publicKey)], alice);
    warp(DELAY);
    setPrice(50_000, { market: BTC });
    await send([ix.acceptTransfer(bob.publicKey, a)], bob);
    expect(positionOf(a).owner.equals(bob.publicKey)).toBe(true);
    setPrice(41_000, { market: BTC }); // a: equity 10 < 20.5
    await send([ix.liquidate(alice.publicKey, a, bob.publicKey)], alice);

    await send([ix.setBackup(alice.publicKey, backup.publicKey)], alice);
    await send([ix.initTrader(backup.publicKey, backup.publicKey), ix.rescue(backup.publicKey, alice.publicKey, backup.publicKey, [b, s], true)], backup);
    for (const p of [b, s]) expect(positionOf(p).owner.equals(backup.publicKey)).toBe(true);
    setPrice(100);
    await send([ix.close(backup.publicKey, b), ix.close(backup.publicKey, s)], backup);
    checkSolvent([alice, bob, backup]);
  });
  it("enforces each market's open interest cap and leverage limit", async () => {
    const small: Market = { ...MARKETS[2], oiCap: 600, maxLeverage: 5 };
    setPrice(2000, { market: small });
    await send([ix.addMarket(admin.publicKey, small)], admin);
    await fails(open(alice, true, 0.3, 100, small), "TooMuchLeverage");
    await open(alice, true, 0.25, 100, small);
    await fails(open(bob, true, 0.1, 100, small), "PoolFull");
    await open(bob, false, 0.25, 100, small); // the other side has its own room
    await open(bob, true, 5, 100); // and so does SOL
  });
  it("only the admin lists markets, in order, with sane limits", async () => {
    const eth = MARKETS[2], add = (m: Market, who = admin) => send([ix.addMarket(who.publicKey, m)], who);
    setPrice(2000, { market: eth });
    await fails(add(eth, alice), "ConstraintHasOne");
    await fails(add({ ...eth, index: 5 }), "BadMarket");
    await fails(add({ ...eth, maxLeverage: 20 }), "BadMarket"); // 20x needs maintenance under 5%
    await add(eth);
    expect(protocol().marketCount).toBe(3);
  });
  it("keeps precision for tokens worth a fraction of a cent", async () => {
    const tiny = MARKETS[2];
    setPrice(0.0000238, { market: tiny });
    await send([ix.addMarket(admin.publicKey, tiny)], admin);
    const p = await open(alice, true, 20_000_000, 100, tiny); // $476
    expect(positionOf(p).entryPrice.toNumber()).toBe(238_000);
    expect(market(tiny).oiLong.toNumber()).toBe(476e6);
  });
});

describe("sending a position", () => {
  it("propose -> timelock -> accept moves position and margin", async () => {
    const p = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice);
    expect(positionOf(p).owner.equals(alice.publicKey)).toBe(true);
    await fails(send([ix.acceptTransfer(bob.publicKey, p)], bob), "Timelocked");
    await fails(send([ix.removeMargin(alice.publicKey, p, usd(1))], alice), "TransferPending");
    warp(DELAY); setPrice(101);
    await fails(send([ix.acceptTransfer(backup.publicKey, p)], backup), "AccountNotInitialized");
    await send([ix.acceptTransfer(bob.publicKey, p)], bob);
    expect(positionOf(p).owner.equals(bob.publicKey)).toBe(true);
    await fails(send([ix.close(alice.publicKey, p)], alice), "ConstraintHasOne");
    await send([ix.close(bob.publicKey, p)], bob);
    expect(free(bob)).toBeGreaterThan(1100);
    checkSolvent([alice, bob]);
  });
  it("sender can cancel, receiver can decline, strangers cannot interfere", async () => {
    const p = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice);
    await fails(send([ix.cancelTransfer(admin.publicKey, p, alice.publicKey)], admin), "Unauthorized");
    await send([ix.cancelTransfer(alice.publicKey, p, alice.publicKey)], alice);
    await fails(send([ix.acceptTransfer(bob.publicKey, p)], bob), "Unauthorized");
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice);
    await send([ix.cancelTransfer(bob.publicKey, p, alice.publicKey)], bob);
    expect(positionOf(p).owner.equals(alice.publicKey)).toBe(true);
  });
  it("refuses to send a position that is about to be liquidated", async () => {
    const p = await open(alice, true, 10, 100);
    setPrice(94);
    await fails(send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice), "Unhealthy");
  });
});

describe("rescue", () => {
  beforeEach(() => send([ix.setBackup(alice.publicKey, backup.publicKey)], alice));

  it("transfer to the backup wallet is instant", async () => {
    const p = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, p, backup.publicKey)], alice);
    expect(positionOf(p).owner.equals(backup.publicKey)).toBe(true);
  });
  it("backup cancels a thief's timelocked transfer", async () => {
    const p = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, p, bob.publicKey)], alice); // thief holds alice's key
    await send([ix.cancelTransfer(backup.publicKey, p, alice.publicKey)], backup);
    warp(DELAY); setPrice(100);
    await fails(send([ix.acceptTransfer(bob.publicKey, p)], bob), "Unauthorized");
  });
  it("backup rescues everything mid-attack, even with a stale oracle", async () => {
    const a = await open(alice, true, 5, 100), b = await open(alice, false, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, a, bob.publicKey)], alice);
    await send([ix.requestWithdraw(alice.publicKey, usd(500))], alice);
    const collateral = free(alice);
    warp(MAX_PRICE_AGE + 10); // price is now stale
    await fails(send([ix.close(alice.publicKey, b)], alice), "StalePrice");
    await send([ix.initTrader(backup.publicKey, backup.publicKey), ix.rescue(backup.publicKey, alice.publicKey, backup.publicKey, [a, b], true)], backup);
    for (const p of [a, b]) {
      expect(positionOf(p).owner.equals(backup.publicKey)).toBe(true);
      expect(positionOf(p).pendingOwner.equals(PublicKey.default)).toBe(true);
    }
    expect(free(backup)).toBe(collateral);
    expect(free(alice)).toBe(0);
    setPrice(100);
    await fails(send([ix.acceptTransfer(bob.publicKey, a)], bob), "Unauthorized");
    await fails(send([ix.withdraw(alice.publicKey, usd(500))], alice), "BadAmount");
    checkSolvent([alice, bob, backup], [a, b]);
  });
  it("rescues a single position and leaves the rest", async () => {
    const a = await open(alice, true, 5, 100), b = await open(alice, false, 5, 100);
    await send([ix.initTrader(alice.publicKey, backup.publicKey), ix.rescue(alice.publicKey, alice.publicKey, backup.publicKey, [a], false)], alice);
    expect(positionOf(a).owner.equals(backup.publicKey)).toBe(true);
    expect(positionOf(b).owner.equals(alice.publicKey)).toBe(true);
    expect(free(alice)).toBeGreaterThan(0);
  });
  it("strangers cannot rescue, and nobody can pull someone else's position in", async () => {
    const a = await open(alice, true, 5, 100), b = await open(bob, true, 5, 100);
    await send([ix.initTrader(backup.publicKey, backup.publicKey)], backup);
    await fails(send([ix.rescue(bob.publicKey, alice.publicKey, backup.publicKey, [a], true)], bob), "Unauthorized");
    await fails(send([ix.rescue(backup.publicKey, alice.publicKey, backup.publicKey, [b], true)], backup), "Unauthorized");
    await fails(send([ix.rescue(backup.publicKey, bob.publicKey, backup.publicKey, [b], true)], backup), "NoBackup");
  });
  it("a thief cannot close and withdraw: withdrawals wait, and the backup can cancel them", async () => {
    const p = await open(alice, true, 5, 100);
    await send([ix.close(alice.publicKey, p)], alice);
    await fails(send([ix.withdraw(alice.publicKey, usd(900))], alice), "WithdrawNotRequested");
    await send([ix.requestWithdraw(alice.publicKey, usd(900))], alice);
    await fails(send([ix.withdraw(alice.publicKey, usd(900))], alice), "Timelocked");
    await send([ix.cancelWithdraw(backup.publicKey, alice.publicKey)], backup);
    warp(DELAY);
    await fails(send([ix.withdraw(alice.publicKey, usd(900))], alice), "WithdrawNotRequested");
    // the honest path still works
    await send([ix.requestWithdraw(alice.publicKey, usd(900))], alice);
    warp(DELAY);
    await send([ix.withdraw(alice.publicKey, usd(900))], alice);
    checkSolvent([alice, bob]);
  });
  it("a thief cannot swap the backup: changes wait, and the current backup can cancel", async () => {
    await send([ix.setBackup(alice.publicKey, bob.publicKey)], alice);
    expect(traderOf(alice).backup.equals(backup.publicKey)).toBe(true);
    await fails(send([ix.finalizeBackup(alice.publicKey)], alice), "Timelocked");
    await fails(send([ix.cancelBackupChange(bob.publicKey, alice.publicKey)], bob), "Unauthorized");
    await send([ix.cancelBackupChange(backup.publicKey, alice.publicKey)], backup);
    warp(DELAY);
    await fails(send([ix.finalizeBackup(alice.publicKey)], alice), "NothingPending");
    // the honest path, including removal, still works
    await send([ix.setBackup(alice.publicKey, null)], alice);
    await fails(send([ix.withdraw(alice.publicKey, usd(1))], alice), "WithdrawNotRequested");
    warp(DELAY);
    await send([ix.finalizeBackup(alice.publicKey)], alice);
    expect(traderOf(alice).backup.equals(PublicKey.default)).toBe(true);
  });
  it("only the admin can change timelocks, within bounds", async () => {
    await fails(send([ix.setDelays(alice.publicKey, 30, 30)], alice), "ConstraintHasOne");
    await fails(send([ix.setDelays(admin.publicKey, 1, 30)], admin), "BadAmount");
    await send([ix.setDelays(admin.publicKey, 600, 600)], admin);
    expect(protocol().transferDelay.toNumber()).toBe(600);
  });
});

describe("timelocked admin changes", () => {
  const shorter = perp.adminChange.delays(30, 30);
  it("shorter user timelocks wait ADMIN_DELAY in a public proposal; anyone applies it after", async () => {
    await fails(send([ix.setDelays(admin.publicKey, 30, DELAY)], admin), "NeedsTimelock");
    await fails(send([ix.proposeChange(alice.publicKey, shorter)], alice), "ConstraintHasOne");
    await fails(send([ix.proposeChange(admin.publicKey, perp.adminChange.delays(1, 30))], admin), "BadAmount");
    await send([ix.proposeChange(admin.publicKey, shorter)], admin);
    const p = program.coder.accounts.decode("proposal", data(perp.proposalPda(shorter))!);
    expect(p.readyAt.toNumber()).toBe(time() + perp.ADMIN_DELAY);
    await fails(send([ix.proposeChange(admin.publicKey, shorter)], admin), "already in use"); // one pending per kind
    await fails(send([ix.applyChange(admin.publicKey, shorter)], alice), "Timelocked");
    warp(perp.ADMIN_DELAY - 1);
    await fails(send([ix.applyChange(admin.publicKey, shorter)], alice), "Timelocked");
    warp(1);
    await fails(send([ix.applyChange(alice.publicKey, shorter)], alice), "ConstraintAddress"); // rent goes to the admin
    await send([ix.applyChange(admin.publicKey, shorter)], alice);
    expect(protocol().transferDelay.toNumber()).toBe(30);
    expect(data(perp.proposalPda(shorter))).toBeNull();
  });
  it("the admin can cancel a pending proposal", async () => {
    await send([ix.proposeChange(admin.publicKey, shorter)], admin);
    await fails(send([ix.cancelChange(alice.publicKey, shorter)], alice), "ConstraintHasOne");
    await send([ix.cancelChange(admin.publicKey, shorter)], admin);
    warp(perp.ADMIN_DELAY);
    await fails(send([ix.applyChange(admin.publicKey, shorter)], alice), "AccountNotInitialized");
    expect(protocol().transferDelay.toNumber()).toBe(DELAY);
  });
  it("the admin role moves only to a key that signs the handover", async () => {
    const handover = perp.adminChange.admin(bob.publicKey);
    await send([ix.proposeChange(admin.publicKey, handover)], admin);
    warp(perp.ADMIN_DELAY);
    // Signed by someone else than the proposed admin
    const forged = await ix.applyChange(admin.publicKey, handover);
    forged.keys = forged.keys.map((k) => (k.pubkey.equals(bob.publicKey) ? { ...k, pubkey: alice.publicKey } : k));
    await fails(send([forged], alice), "BadWallet");
    await send([ix.applyChange(admin.publicKey, handover)], bob);
    expect(protocol().admin.equals(bob.publicKey)).toBe(true);
    await fails(send([ix.setDelays(admin.publicKey, 600, 600)], admin), "ConstraintHasOne");
    await send([ix.setDelays(bob.publicKey, 600, 600)], bob);
  });
  it("a longer price age limit waits; a shorter one applies at once", async () => {
    await fails(send([ix.setMaxPriceAge(admin.publicKey, SOL, 40)], admin), "NeedsTimelock");
    const longer = perp.adminChange.maxPriceAge(SOL.index, 40);
    await send([ix.proposeChange(admin.publicKey, longer)], admin);
    warp(perp.ADMIN_DELAY);
    // The proposal names its market; another market's account is refused
    const wrong = await ix.applyChange(admin.publicKey, longer);
    wrong.keys = wrong.keys.map((k) => (k.pubkey.equals(new PublicKey(SOL.address)) ? { ...k, pubkey: new PublicKey(BTC.address) } : k));
    await fails(send([wrong], alice), "BadMarket");
    await send([ix.applyChange(admin.publicKey, longer)], alice);
    expect(market(SOL).oracleCfg.maxAge).toBe(40);
    await send([ix.setMaxPriceAge(admin.publicKey, SOL, 20)], admin);
    expect(market(SOL).oracleCfg.maxAge).toBe(20);
  });
});

describe("agent wallet / session key", () => {
  let agent: Keypair;
  beforeEach(() => {
    agent = Keypair.generate();
    svm.airdrop(address(agent.publicKey.toBase58()), lamports(1_000_000_000n));
    // Register an executable dummy at Magic program address so #[commit] account validation reaches our auth checks.
    svm.addProgramFromFile(address("Magic11111111111111111111111111111111111111"), SO);
  });

  async function agentOpen(delegate: Keypair, owner: Keypair, long: boolean, size: number, margin: number, m = SOL): Promise<PositionRef> {
    const id = new BN(nextId++);
    await send([ix.agentOpen(delegate.publicKey, owner.publicKey, m, { id, long, size: qty(size), margin: usd(margin) })], delegate);
    return { address: perp.positionPda(owner.publicKey, id).toBase58(), market: m.address };
  }

  it("delegate can open, add/remove margin, and close with no owner signature after single approval", async () => {
    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600)], alice);
    const p = await agentOpen(agent, alice, true, 10, 200);
    expect(positionOf(p).owner.equals(alice.publicKey)).toBe(true);
    expect(free(alice)).toBe(799);

    await send([ix.agentAddMargin(agent.publicKey, alice.publicKey, p, usd(50))], agent);
    expect(positionOf(p).margin.toNumber()).toBe(250e6);

    await send([ix.agentRemoveMargin(agent.publicKey, alice.publicKey, p, usd(100))], agent);
    expect(positionOf(p).margin.toNumber()).toBe(150e6);

    await send([ix.agentReduce(agent.publicKey, alice.publicKey, p, qty(5))], agent);
    expect(positionOf(p).size.toNumber()).toBe(5e9);
    expect(positionOf(p).margin.toNumber()).toBe(75e6);
    await fails(send([ix.agentReduce(bob.publicKey, alice.publicKey, p, qty(1))], bob), "Unauthorized");

    setPrice(110);
    await send([ix.agentClose(agent.publicKey, alice.publicKey, p)], agent);
    expect(data(new PublicKey(p.address))).toBeNull();
    // Half closed flat at $100 (fee 0.5), half at $110 (+$50, fee 0.55)
    expect(free(alice)).toBeCloseTo(1000 - 1 + 50 - 0.5 - 0.55, 5);
    checkSolvent([alice, bob]);
  });

  it("enforces per-trade max_margin limit when set", async () => {
    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600, usd(150))], alice);
    await fails(agentOpen(agent, alice, true, 10, 151), "OverSessionLimit");
    const p = await agentOpen(agent, alice, true, 5, 100);
    await fails(send([ix.agentAddMargin(agent.publicKey, alice.publicKey, p, usd(151))], agent), "OverSessionLimit");
    await send([ix.agentAddMargin(agent.publicKey, alice.publicKey, p, usd(150))], agent);
    expect(positionOf(p).margin.toNumber()).toBe(250e6);
    checkSolvent([alice, bob], [p]);
  });

  it("rejects forbidden delegate actions on-chain: withdraw, transfer, accept, backup change, rescue", async () => {
    await send([ix.setBackup(alice.publicKey, backup.publicKey), ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600)], alice);
    const p = await agentOpen(agent, alice, true, 5, 100);

    // Withdraw / requestWithdraw: delegate cannot touch owner's collateral
    await fails(send([ix.requestWithdraw(agent.publicKey, usd(100))], agent), "AccountNotInitialized");
    await fails(
      send([
        program.methods.withdraw(usd(100)).accountsPartial({
          owner: agent.publicKey, protocol: perp.PROTOCOL, authority: perp.AUTHORITY,
          trader: perp.traderPda(alice.publicKey), vault: perp.VAULT, userToken: perp.tokenAccount(alice.publicKey),
        }).instruction(),
      ], agent),
      "ConstraintSeeds",
    );

    // Propose transfer of alice's position as delegate
    await fails(
      send([
        program.methods.proposeTransfer(bob.publicKey).accountsPartial({
          owner: agent.publicKey, protocol: perp.PROTOCOL, market: new PublicKey(p.market),
          trader: perp.traderPda(alice.publicKey), position: new PublicKey(p.address),
          oracle: perp.ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: perp.priceFeedOf(p.market, "l1"),
        }).instruction(),
      ], agent),
      "ConstraintSeeds",
    );

    // Accept a transfer offered to alice as delegate
    const bobPos = await open(bob, true, 5, 100);
    await send([ix.proposeTransfer(bob.publicKey, bobPos, alice.publicKey)], bob);
    warp(DELAY); setPrice(100);
    await fails(
      send([
        program.methods.acceptTransfer().accountsPartial({
          receiver: agent.publicKey, market: new PublicKey(bobPos.market),
          trader: perp.traderPda(alice.publicKey), position: new PublicKey(bobPos.address),
          oracle: perp.ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: perp.priceFeedOf(bobPos.market, "l1"),
        }).instruction(),
      ], agent),
      "ConstraintSeeds",
    );
    // Even if agent has its own trader account, pending_owner is alice, not agent
    await send([ix.initTrader(agent.publicKey, agent.publicKey)], agent);
    await fails(send([ix.acceptTransfer(agent.publicKey, bobPos)], agent), "Unauthorized");
    // Alice herself can still accept
    await send([ix.acceptTransfer(alice.publicKey, bobPos)], alice);
    expect(positionOf(bobPos).owner.equals(alice.publicKey)).toBe(true);

    // Set backup / rescue as delegate
    await fails(
      send([
        program.methods.setBackup(bob.publicKey).accountsPartial({
          owner: agent.publicKey, protocol: perp.PROTOCOL, trader: perp.traderPda(alice.publicKey),
        }).instruction(),
      ], agent),
      "ConstraintSeeds",
    );
    await send([ix.initTrader(backup.publicKey, backup.publicKey)], backup);
    await fails(send([ix.rescue(agent.publicKey, alice.publicKey, backup.publicKey, [p], true)], agent), "Unauthorized");

    // Stranger cannot use alice's session
    await fails(agentOpen(bob, alice, true, 1, 50), "Unauthorized");

    // Backup can still rescue a position opened by the delegate
    await send([ix.rescue(backup.publicKey, alice.publicKey, backup.publicKey, [p, bobPos], true)], backup);
    expect(positionOf(p).owner.equals(backup.publicKey)).toBe(true);
    expect(free(alice)).toBe(0);
    checkSolvent([alice, bob, backup], [p, bobPos]);
  });

  it("enforces expiry on-chain and allows owner to re-approve", async () => {
    await fails(send([ix.approveAgent(alice.publicKey, agent.publicKey, time() - 1)], alice), "BadExpiry");
    await fails(send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 8 * 86_400)], alice), "BadExpiry");
    await fails(send([ix.approveAgent(alice.publicKey, alice.publicKey, time() + 60)], alice), "BadWallet");

    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 120)], alice);
    const p = await agentOpen(agent, alice, true, 5, 100);

    warp(120); setPrice(100);
    await fails(agentOpen(agent, alice, true, 1, 50), "SessionExpired");
    await fails(send([ix.agentAddMargin(agent.publicKey, alice.publicKey, p, usd(10))], agent), "SessionExpired");
    await fails(send([ix.agentRemoveMargin(agent.publicKey, alice.publicKey, p, usd(10))], agent), "SessionExpired");
    await fails(send([ix.agentClose(agent.publicKey, alice.publicKey, p)], agent), "SessionExpired");

    // Re-approve restores trading
    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 300)], alice);
    await send([ix.agentClose(agent.publicKey, alice.publicKey, p)], agent);
    expect(data(new PublicKey(p.address))).toBeNull();
  });

  it("revokes immediately on-chain", async () => {
    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600)], alice);
    const p = await agentOpen(agent, alice, true, 5, 100);

    await send([ix.revokeAgent(alice.publicKey)], alice);
    expect(data(perp.agentSessionPda(alice.publicKey))).toBeNull();

    await fails(agentOpen(agent, alice, true, 1, 50), "AccountNotInitialized");
    await fails(send([ix.agentAddMargin(agent.publicKey, alice.publicKey, p, usd(10))], agent), "AccountNotInitialized");
    await fails(send([ix.agentRemoveMargin(agent.publicKey, alice.publicKey, p, usd(10))], agent), "AccountNotInitialized");
    await fails(send([ix.agentClose(agent.publicKey, alice.publicKey, p)], agent), "AccountNotInitialized");

    // Owner can still close the position directly
    await send([ix.close(alice.publicKey, p)], alice);
    expect(data(new PublicKey(p.address))).toBeNull();
  });
});

describe("ephemeral rollups (ER)", () => {
  let agent: Keypair;
  const SLOT_1 = new BN(1_000_000);
  const SLOT_2 = new BN(1_000_001);

  beforeEach(() => {
    agent = Keypair.generate();
    svm.airdrop(address(agent.publicKey.toBase58()), lamports(1_000_000_000n));
    // Register an executable dummy at Magic program address so #[commit] account validation reaches our auth checks.
    svm.addProgramFromFile(address("Magic11111111111111111111111111111111111111"), SO);
  });

  const ledgerOf = (w: Keypair) => program.coder.accounts.decode("erLedger", data(perp.erLedgerPda(w.publicKey))!);

  it("opens, edits margin, closes, reuses slot, and settles deltas into Market with exact solvency", async () => {
    await send([
      ix.initErLedger(alice.publicKey),
      ix.reserveEr(alice.publicKey, SOL.address, usd(5000), usd(5000)),
      ix.reserveEr(alice.publicKey, BTC.address, usd(5000), usd(5000)),
      ix.initPositionSlot(alice.publicKey, SLOT_1),
    ], alice);
    const slotRef: PositionRef = { address: perp.positionPda(alice.publicKey, SLOT_1).toBase58(), market: SOL.address };

    // Shared Market is read-only during ER open; Bob can trade on L1 concurrently with zero contention
    const marketBefore = market(SOL);
    await send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(10), margin: usd(200) })], alice);
    expect(market(SOL).pool.toNumber()).toBe(marketBefore.pool.toNumber()); // Market untouched in ER!
    expect(free(alice)).toBe(799); // 200 margin + 1 fee

    // Concurrent L1 trade by Bob on the same Market works seamlessly
    const bobPos = await open(bob, false, 5, 100, SOL);
    expect(positionOf(bobPos).size.toNumber()).toBe(5e9);

    // Slot in use rejects duplicate open
    await fails(
      send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(1), margin: usd(50) })], alice),
      "SlotInUse",
    );

    // Margin edits work with read-only Market
    await send([ix.addMargin(alice.publicKey, slotRef, usd(50))], alice);
    expect(positionOf(slotRef).margin.toNumber()).toBe(250_000_000);
    await send([ix.removeMargin(alice.publicKey, slotRef, usd(50))], alice);
    expect(positionOf(slotRef).margin.toNumber()).toBe(200_000_000);

    // Close in ER at +$100 profit ($110 price) -> slot is cleared (size=0) and immediately reusable
    setPrice(110);
    await send([ix.erClose(alice.publicKey, alice.publicKey, slotRef)], alice);
    expect(positionOf(slotRef).size.toNumber()).toBe(0);
    expect(free(alice)).toBeCloseTo(1097.9, 1);

    // Reuse the same slot immediately on BTC
    const slotBtc: PositionRef = { address: slotRef.address, market: BTC.address };
    await send([ix.erOpen(alice.publicKey, alice.publicKey, BTC, { id: SLOT_1, long: false, size: qty(0.01), margin: usd(100) })], alice);
    expect(positionOf(slotBtc).size.toNumber()).toBe(10_000_000);
    await send([ix.erClose(alice.publicKey, alice.publicKey, slotBtc)], alice);
    expect(positionOf(slotBtc).size.toNumber()).toBe(0);

    // The borrow fee applies in the ER too, and stays in the session pool until settled
    await send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(10), margin: usd(200) })], alice);
    const beforeFee = free(alice);
    warp(100 * 3600); // $1100 notional at $110: 0.1% = $1.10
    setPrice(110);
    // Partial close in the ER: 40% with its share of margin, borrow fee and close fee
    await send([ix.erReduce(alice.publicKey, alice.publicKey, slotRef, qty(4))], alice);
    expect(positionOf(slotRef).size.toNumber()).toBe(6e9);
    expect(free(alice) - beforeFee).toBeCloseTo(80 - 0.44 - 0.44, 5);
    await fails(send([ix.erReduce(bob.publicKey, alice.publicKey, slotRef, qty(1))], bob), "Unauthorized");
    await send([ix.erClose(alice.publicKey, alice.publicKey, slotRef)], alice);
    expect(free(alice) - beforeFee).toBeCloseTo(200 - 1.1 - 1.1, 5); // margin back, minus borrow and close fee

    // Settle both markets on L1 and verify exact vault solvency!
    await send([ix.settleErMarket(alice.publicKey, SOL.address), ix.settleErMarket(alice.publicKey, BTC.address)], bob); // permissionless
    const l = ledgerOf(alice);
    expect(l.deltas.every((d: { poolDelta: BN }) => d.poolDelta.eqn(0))).toBe(true);
    checkSolvent([alice, bob], [bobPos]);
  });

  it("supports session-key (agent) trading in ER while still blocking privileged actions", async () => {
    await send([
      ix.initErLedger(alice.publicKey),
      ix.reserveEr(alice.publicKey, SOL.address, usd(5000), usd(5000)),
      ix.reserveEr(alice.publicKey, BTC.address, usd(5000), usd(5000)),
      ix.initPositionSlot(alice.publicKey, SLOT_1),
      ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600, usd(150)),
      ix.setBackup(alice.publicKey, backup.publicKey),
    ], alice);
    const slotRef: PositionRef = { address: perp.positionPda(alice.publicKey, SLOT_1).toBase58(), market: SOL.address };

    // Over max_margin cap rejected
    await fails(
      send([ix.erOpen(agent.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(5), margin: usd(200) }, true)], agent),
      "OverSessionLimit",
    );

    // Within cap succeeds with ONLY delegate signature
    await send([ix.erOpen(agent.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(5), margin: usd(100) }, true)], agent);
    await send([ix.agentAddMargin(agent.publicKey, alice.publicKey, slotRef, usd(25))], agent);
    await send([ix.agentRemoveMargin(agent.publicKey, alice.publicKey, slotRef, usd(25))], agent);

    // Delegate STILL forbidden from privileged actions (rescue_in_er, commit_er undelegate, propose_transfer)
    await fails(send([ix.rescueInEr(agent.publicKey, alice.publicKey, [slotRef], true)], agent), "Unauthorized");
    await fails(send([ix.commitEr(agent.publicKey, alice.publicKey, [slotRef], true, true)], agent), "Unauthorized");
    await fails(send([ix.proposeTransfer(agent.publicKey, slotRef, bob.publicKey)], agent), "AccountNotInitialized");

    // Delegate can close in ER
    await send([ix.erClose(agent.publicKey, alice.publicKey, slotRef, true)], agent);
    expect(positionOf(slotRef).size.toNumber()).toBe(0);
    await send([ix.settleErMarket(alice.publicKey, SOL.address)], alice);
    checkSolvent([alice, bob]);
  });

  it("supports transfer propose, cancel, and accept on ER-opened positions", async () => {
    await send([
      ix.initErLedger(alice.publicKey),
      ix.reserveEr(alice.publicKey, SOL.address, usd(5000), usd(5000)),
      ix.reserveEr(alice.publicKey, BTC.address, usd(5000), usd(5000)),
      ix.initPositionSlot(alice.publicKey, SLOT_1),
      ix.initPositionSlot(alice.publicKey, SLOT_2),
      ix.setBackup(alice.publicKey, backup.publicKey),
    ], alice);
    const slot1: PositionRef = { address: perp.positionPda(alice.publicKey, SLOT_1).toBase58(), market: SOL.address };
    const slot2: PositionRef = { address: perp.positionPda(alice.publicKey, SLOT_2).toBase58(), market: SOL.address };

    // Empty slot cannot be transferred
    await fails(send([ix.proposeTransfer(alice.publicKey, slot1, bob.publicKey)], alice), "ConstraintHasOne");

    await send([
      ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(5), margin: usd(100) }),
      ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_2, long: false, size: qty(5), margin: usd(100) }),
    ], alice);

    // Propose and cancel (by backup)
    await send([ix.proposeTransfer(alice.publicKey, slot1, bob.publicKey)], alice);
    expect(positionOf(slot1).pendingOwner.equals(bob.publicKey)).toBe(true);
    await send([ix.cancelTransfer(backup.publicKey, slot1, alice.publicKey)], backup);
    expect(positionOf(slot1).pendingOwner.equals(PublicKey.default)).toBe(true);

    // Propose and accept by Bob after timelock
    await send([ix.proposeTransfer(alice.publicKey, slot2, bob.publicKey)], alice);
    warp(DELAY); setPrice(100);
    await send([ix.acceptTransfer(bob.publicKey, slot2)], bob);
    expect(positionOf(slot2).owner.equals(bob.publicKey)).toBe(true);

    // Settle and verify solvency
    await send([ix.settleErMarket(alice.publicKey, SOL.address)], alice);
    checkSolvent([alice, bob], [slot1, slot2]);
  });

  it("rejects unauthorized rescue_in_er and empty claim_er_rescue", async () => {
    await send([
      ix.initErLedger(alice.publicKey),
      ix.reserveEr(alice.publicKey, SOL.address, usd(5000), usd(5000)),
      ix.reserveEr(alice.publicKey, BTC.address, usd(5000), usd(5000)),
      ix.initPositionSlot(alice.publicKey, SLOT_1),
      ix.initTrader(alice.publicKey, backup.publicKey),
      ix.setBackup(alice.publicKey, backup.publicKey),
    ], alice);
    const slot1: PositionRef = { address: perp.positionPda(alice.publicKey, SLOT_1).toBase58(), market: SOL.address };
    await send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id: SLOT_1, long: true, size: qty(5), margin: usd(100) })], alice);

    // Stranger (bob) cannot call rescue_in_er
    await fails(send([ix.rescueInEr(bob.publicKey, alice.publicKey, [slot1], true)], bob), "Unauthorized");
    // claim_er_rescue fails when nothing is pending
    await fails(send([ix.claimErRescue(alice.publicKey, backup.publicKey)], backup), "NothingToClaim");
  });
});
