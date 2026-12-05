/** Runs the real compiled program in LiteSVM. Prices come from a Pyth-format account we write into
 *  the SVM, so the same oracle code path runs here and on devnet. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { BN } from "@coral-xyz/anchor";
import { AccountLayout } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import * as perp from "../lib/perp";
import { MARKETS, MAX_PRICE_AGE, px, qty, usd, type Market, type PositionRef } from "../lib/perp";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const PYTH_PROGRAM = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const [SOL, BTC] = MARKETS;
const DELAY = 60;

const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
let svm: LiteSVM;
let admin: Keypair, alice: Keypair, bob: Keypair, backup: Keypair;
let nextId = 1;

const time = () => Number(svm.getClock().unixTimestamp);
function warp(secs: number) {
  const c = svm.getClock();
  c.unixTimestamp = c.unixTimestamp + BigInt(secs);
  svm.setClock(c);
}
function setPrice(price: number, o: { conf?: number; age?: number; owner?: string; feed?: string; verified?: boolean; market?: Market } = {}) {
  const m = o.market ?? SOL;
  const d = Buffer.alloc(134);
  Buffer.from("22f123639d7ef4cd", "hex").copy(d);
  d[40] = o.verified === false ? 0 : 1;
  Buffer.from(o.feed ?? m.feedId, "hex").copy(d, 41);
  d.writeBigInt64LE(BigInt(Math.round(price * 1e8)), 73);
  d.writeBigUInt64LE(BigInt(Math.round((o.conf ?? 0) * 1e8)), 81);
  d.writeInt32LE(-8, 89);
  d.writeBigInt64LE(BigInt(time() - (o.age ?? 0)), 93);
  svm.setAccount({ address: address(m.priceFeed), data: d, executable: false, lamports: lamports(10_000_000n), programAddress: address(o.owner ?? PYTH_PROGRAM), space: 134n });
}
async function send(ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  svm.expireBlockhash();
  const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: svm.latestBlockhash() as string });
  tx.add(...(await Promise.all(ixs)));
  tx.sign(...signers);
  const r = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as never);
  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") + r.err());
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
/** The vault must always hold exactly what the ledger says. */
function checkSolvent(wallets: Keypair[], positions: PositionRef[] = []) {
  const vault = Number(AccountLayout.decode(data(perp.VAULT)!).amount);
  const sum = wallets.reduce((s, w) => s + traderOf(w).collateral.toNumber(), 0)
    + positions.reduce((s, p) => s + positionOf(p).margin.toNumber(), 0) + [SOL, BTC].reduce((s, m) => s + market(m).pool.toNumber(), 0);
  expect(vault).toBe(sum);
}

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  [admin, alice, bob, backup] = Array.from({ length: 4 }, () => Keypair.generate());
  for (const k of [admin, alice, bob, backup]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  setPrice(100);
  setPrice(50_000, { market: BTC });
  await send([ix.initProtocol(admin.publicKey, DELAY, DELAY)], admin);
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

describe("oracle", () => {
  it("rejects stale, uncertain, unverified, wrong-feed and fake-owner prices", async () => {
    setPrice(100, { age: MAX_PRICE_AGE }); await open(alice, true, 1, 50);
    setPrice(100, { age: MAX_PRICE_AGE + 1 }); await fails(open(alice, true, 1, 50), "StalePrice");
    setPrice(100, { conf: 1.5 }); await fails(open(alice, true, 1, 50), "PriceUncertain");
    setPrice(100, { verified: false }); await fails(open(alice, true, 1, 50), "BadOracle");
    setPrice(100, { feed: "00".repeat(32) }); await fails(open(alice, true, 1, 50), "BadOracle");
    setPrice(100, { owner: perp.PROGRAM_ID.toBase58() }); await fails(open(alice, true, 1, 50), "BadOracle");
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
    // the right market with the wrong price account
    const close = await ix.close(alice.publicKey, b);
    close.keys.find((k) => k.pubkey.toBase58() === BTC.priceFeed)!.pubkey = new PublicKey(SOL.priceFeed);
    await fails(send([close], alice), "ConstraintHasOne");
  });
  it("rejects a price update that carries another market's feed id", async () => {
    setPrice(100, { market: BTC, feed: SOL.feedId });
    await fails(open(alice, true, 0.01, 100, BTC), "BadOracle");
  });
  it("sends, accepts, liquidates and rescues positions on a second market", async () => {
    const a = await open(alice, true, 0.01, 100, BTC), b = await open(alice, false, 0.01, 100, BTC), s = await open(alice, true, 5, 100);
    await send([ix.proposeTransfer(alice.publicKey, a, bob.publicKey)], alice);
    warp(DELAY);
    await send([ix.acceptTransfer(bob.publicKey, a)], bob);
    expect(positionOf(a).owner.equals(bob.publicKey)).toBe(true);
    setPrice(41_000, { market: BTC }); // a: equity 10 < 20.5
    await send([ix.liquidate(alice.publicKey, a, bob.publicKey)], alice);

    await send([ix.setBackup(alice.publicKey, backup.publicKey)], alice);
    await send([ix.initTrader(backup.publicKey, backup.publicKey), ix.rescue(backup.publicKey, alice.publicKey, backup.publicKey, [b, s], true)], backup);
    for (const p of [b, s]) expect(positionOf(p).owner.equals(backup.publicKey)).toBe(true);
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
  it("only the admin lists markets, in order, with sane limits and the right feed", async () => {
    const eth = MARKETS[2], add = (m: Market, who = admin) => send([ix.addMarket(who.publicKey, m)], who);
    setPrice(2000, { market: eth });
    await fails(add(eth, alice), "ConstraintHasOne");
    await fails(add({ ...eth, index: 5 }), "BadMarket");
    await fails(add({ ...eth, maxLeverage: 20 }), "BadMarket"); // 20x needs maintenance under 5%
    await fails(add({ ...eth, feedId: SOL.feedId }), "BadOracle");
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
