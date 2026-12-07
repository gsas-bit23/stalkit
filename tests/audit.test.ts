/** Regression tests for the security audit (Dec 2026), run in the real compiled program (LiteSVM).
 *  `it.fails` marks a known bug: the test asserts the CORRECT behaviour and is expected to fail until the fix
 *  lands, at which point vitest reports it and the marker is removed. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { BN } from "@coral-xyz/anchor";
import { AccountLayout } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import * as perp from "../lib/perp";
import { lazerFeedAccount, MAGICBLOCK_ORACLE, PRICE_UPDATE_V2, PRICE_UPDATE_V3, PYTH_RECEIVER, pythFeedAccount } from "../lib/price-feeds";
import { MARKETS, qty, usd, type Market, type PositionRef } from "../lib/perp";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const [SOL] = MARKETS;
/** A small market (cap 600 mUSDC per side) with no Lazer feed on chain, so ER instructions use its Pyth account. */
const SMALL: Market = { ...MARKETS[2], oiCap: 600, maxLeverage: 5 };
const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
let svm: LiteSVM;
let admin: Keypair, alice: Keypair, bob: Keypair;
let nextId = 1;

const time = () => Number(svm.getClock().unixTimestamp);
function feedData(o: { price: number; feedId: string; disc?: Buffer; age?: number }): Buffer {
  const d = Buffer.alloc(134);
  (o.disc ?? PRICE_UPDATE_V2).copy(d, 0);
  d[40] = 1;
  Buffer.from(o.feedId, "hex").copy(d, 41);
  d.writeBigInt64LE(BigInt(Math.round(o.price * 1e8)), 73);
  d.writeBigUInt64LE(0n, 81);
  d.writeInt32LE(-8, 89);
  d.writeBigInt64LE(BigInt(time() - (o.age ?? 0)), 93);
  return d;
}
function put(key: PublicKey, owner: PublicKey, data: Buffer) {
  svm.setAccount({ address: address(key.toBase58()), data: new Uint8Array(data), executable: false, lamports: lamports(10_000_000n), programAddress: address(owner.toBase58()), space: BigInt(data.length) });
}
const setPyth = (price: number, m: Market = SOL) => put(pythFeedAccount(m.feedId), PYTH_RECEIVER, feedData({ price, feedId: m.feedId }));
const setLazer = (price: number) => {
  const d = feedData({ price, feedId: "00".repeat(32), disc: PRICE_UPDATE_V3 });
  d.writeInt32LE(8, 89);
  put(lazerFeedAccount(SOL.lazerId!), MAGICBLOCK_ORACLE, d);
};

type Ixs = (Promise<TransactionInstruction> | TransactionInstruction)[];
async function send(ixs: Ixs, ...signers: Keypair[]) {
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
const exists = (k: PublicKey) => svm.getAccount(address(k.toBase58())).exists;
const decode = (name: string, k: PublicKey) => program.coder.accounts.decode(name, data(k));

/** Every position this test opened, so the invariant can sum their margin. */
let opened: PublicKey[] = [];
/** The program's core rule: vault == Σ free collateral + Σ open margin + Σ market pools (+ ER rescue escrow). */
function invariant(wallets: Keypair[], markets: Market[]) {
  const vault = BigInt(AccountLayout.decode(data(perp.VAULT)).amount);
  let sum = 0n;
  for (const w of wallets) {
    sum += BigInt(decode("trader", perp.traderPda(w.publicKey)).collateral.toString());
    if (exists(perp.erLedgerPda(w.publicKey))) sum += BigInt(decode("erLedger", perp.erLedgerPda(w.publicKey)).pendingRescueCollateral.toString());
  }
  for (const p of opened) if (exists(p)) sum += BigInt(decode("position", p).margin.toString());
  for (const m of markets) sum += BigInt(decode("market", new PublicKey(m.address)).pool.toString());
  return { vault, sum };
}

/** ER open on a market whose Lazer feed is not set on chain: point the instruction at the Pyth account. */
async function erOpen(w: Keypair, m: Market, size: number, margin: number, long = true): Promise<PositionRef> {
  const id = new BN(nextId++);
  await send([ix.initPositionSlot(w.publicKey, id)], w);
  const i = await ix.erOpen(w.publicKey, w.publicKey, m, { id, long, size: qty(size), margin: usd(margin) });
  if (m.lazerId) i.keys = i.keys.map((k) => (k.pubkey.equals(lazerFeedAccount(m.lazerId!)) ? { ...k, pubkey: pythFeedAccount(m.feedId) } : k));
  await send([i], w);
  const address = perp.positionPda(w.publicKey, id);
  opened.push(address);
  return { address: address.toBase58(), market: m.address };
}
async function erClose(w: Keypair, p: PositionRef, m: Market) {
  const i = await ix.erClose(w.publicKey, w.publicKey, p);
  if (m.lazerId) i.keys = i.keys.map((k) => (k.pubkey.equals(lazerFeedAccount(m.lazerId!)) ? { ...k, pubkey: pythFeedAccount(m.feedId) } : k));
  await send([i], w);
}

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  [admin, alice, bob] = Array.from({ length: 3 }, () => Keypair.generate());
  for (const k of [admin, alice, bob]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  opened = [];
  await send([ix.initProtocol(admin.publicKey, 60, 60), ix.setOracle(admin.publicKey, Keypair.generate().publicKey, 75)], admin);
  await send([ix.addMarket(admin.publicKey, SOL), ix.addMarket(admin.publicKey, MARKETS[1]), ix.addMarket(admin.publicKey, SMALL), ix.setLazerFeed(admin.publicKey, SOL)], admin);
  for (const w of [alice, bob]) {
    await send([ix.initTrader(w.publicKey, w.publicKey), ix.createTokenAccount(w.publicKey), ix.faucet(w.publicKey), ix.deposit(w.publicKey, usd(1000)), ix.initErLedger(w.publicKey)], w);
  }
  setPyth(100);
  setPyth(100, SMALL);
  setLazer(100);
});

describe("vault invariant helper", () => {
  it("holds through ordinary L1 trading", async () => {
    const id = new BN(nextId++);
    await send([ix.open(alice.publicKey, SOL, { id, long: true, size: qty(5), margin: usd(100) })], alice);
    opened.push(perp.positionPda(alice.publicKey, id));
    let { vault, sum } = invariant([alice, bob], [SOL, MARKETS[1], SMALL]);
    expect(vault).toBe(sum);
    setPyth(110);
    await send([ix.close(alice.publicKey, { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address })], alice);
    ({ vault, sum } = invariant([alice, bob], [SOL, MARKETS[1], SMALL]));
    expect(vault).toBe(sum);
  });
});

describe("audit #1: ER trades must respect the market's shared caps", () => {
  it.fails("a second wallet cannot open past the shared OI cap through ER instructions", async () => {
    await erOpen(alice, SMALL, 5, 100); // 500 of 600
    await fails(erOpen(bob, SMALL, 5, 100), "PoolFull"); // today: succeeds, each wallet sees the whole cap
  });
  it.fails("winners in ER sessions cannot be paid more than the pool holds (vault stays solvent)", async () => {
    const a = await erOpen(alice, SMALL, 5, 100);
    const b = await erOpen(bob, SMALL, 5, 100);
    setPyth(200, SMALL); // price doubles: each long is +500, together more than the 600 pool
    await erClose(alice, a, SMALL);
    await erClose(bob, b, SMALL);
    await send([ix.settleErMarket(alice.publicKey, SMALL.address), ix.settleErMarket(bob.publicKey, SMALL.address)], admin);
    const { vault, sum } = invariant([alice, bob], [SOL, MARKETS[1], SMALL]);
    expect(vault).toBe(sum); // today: sum > vault, the pool saturated at 0 and the shortfall was hidden
  });
});

describe("audit #4: remove_margin must not let the trader pick the price source", () => {
  it.fails("on Solana, remove_margin refuses the MagicBlock Lazer account", async () => {
    const id = new BN(nextId++);
    await send([ix.open(alice.publicKey, SOL, { id, long: true, size: qty(10), margin: usd(200) })], alice);
    const p = { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address };
    setLazer(130); // a different, more favourable source
    await fails(send([ix.removeMargin(alice.publicKey, p, usd(50), "er")], alice), "WrongFeedOwner");
  });
});
