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
import { ER_VALIDATOR } from "../lib/er";
import { privacyInstructions, TEE_VALIDATOR } from "../lib/privacy/program";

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
const setLazer = (price: number, age = 0) => {
  const d = feedData({ price, feedId: "00".repeat(32), disc: PRICE_UPDATE_V3, age });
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
  /** Long 10 SOL at 100 with 200 margin, 10x max: removing 50 is fine at 100 and too much at 90. */
  async function longSol() {
    const id = new BN(nextId++);
    await send([ix.open(alice.publicKey, SOL, { id, long: true, size: qty(10), margin: usd(200) })], alice);
    opened.push(perp.positionPda(alice.publicKey, id));
    return { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address };
  }
  const swap = (i: TransactionInstruction, from: PublicKey, to: PublicKey) => {
    i.keys = i.keys.map((k) => (k.pubkey.equals(from) ? { ...k, pubkey: to } : k));
    return i;
  };
  it("uses a fresh Lazer price when one exists (inside an ER), whatever Pyth says", async () => {
    const p = await longSol();
    setLazer(90);
    await fails(send([ix.removeMargin(alice.publicKey, p, usd(50))], alice), "TooMuchLeverage");
    await send([ix.removeMargin(alice.publicKey, p, usd(5))], alice);
  });
  it("the trader cannot leave the Lazer account out or pass it as the Pyth one", async () => {
    const p = await longSol();
    setLazer(90);
    const lazer = lazerFeedAccount(SOL.lazerId!);
    const other = swap(await ix.removeMargin(alice.publicKey, p, usd(50)), lazer, lazerFeedAccount(MARKETS[1].lazerId!));
    await fails(send([other], alice), "WrongFeed");
    const none = await ix.removeMargin(alice.publicKey, p, usd(50));
    none.keys = none.keys.map((k, n) => (n === none.keys.length - 1 && k.pubkey.equals(lazer) ? { ...k, pubkey: PublicKey.default } : k));
    await fails(send([none], alice), "WrongFeed");
    // Lazer account in both slots: the fresh Lazer price is still the one used, so nothing is gained.
    const asPyth = swap(await ix.removeMargin(alice.publicKey, p, usd(50)), pythFeedAccount(SOL.feedId), lazer);
    await fails(send([asPyth], alice), "TooMuchLeverage");
    // With no fresh Lazer price, the Pyth slot only takes a Pyth receiver account.
    setLazer(90, 11);
    await fails(send([swap(await ix.removeMargin(alice.publicKey, p, usd(50)), pythFeedAccount(SOL.feedId), lazer)], alice), "WrongFeedOwner");
  });
  it("falls back to Pyth when there is no fresh Lazer price (Solana)", async () => {
    const p = await longSol();
    setLazer(90, 11); // stale: as good as absent
    await send([ix.removeMargin(alice.publicKey, p, usd(50))], alice);
  });
  it("a market without a Lazer feed on chain ignores the Lazer account", async () => {
    const id = new BN(nextId++);
    await send([ix.open(alice.publicKey, SMALL, { id, long: true, size: qty(5), margin: usd(200) })], alice);
    opened.push(perp.positionPda(alice.publicKey, id));
    await send([ix.removeMargin(alice.publicKey, { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SMALL.address }, usd(50))], alice);
    const { vault, sum } = invariant([alice, bob], [SOL, MARKETS[1], SMALL]);
    expect(vault).toBe(sum);
  });
});

describe("audit #3: accounts can only be delegated to an approved ER validator", () => {
  const pxi = privacyInstructions(program);
  const rogue = Keypair.generate().publicKey;
  /** The check runs before the CPI into MagicBlock's delegation program (not loaded here), so an approved
   *  validator gets past it and then fails on the missing program: anything but ValidatorNotAllowed. */
  const passesCheck = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: Error) => e.message);
    expect(err ?? "").not.toContain("ValidatorNotAllowed");
    expect(err ?? "").not.toContain("AccountNotInitialized");
  };
  it("only the admin sets the list: at most 8, no empty keys", async () => {
    await fails(send([ix.setValidators(alice.publicKey, [ER_VALIDATOR])], alice), "ConstraintHasOne");
    await fails(send([ix.setValidators(admin.publicKey, Array.from({ length: 9 }, () => Keypair.generate().publicKey))], admin), "BadWallet");
    await fails(send([ix.setValidators(admin.publicKey, [PublicKey.default])], admin), "BadWallet");
    await send([ix.setValidators(admin.publicKey, [ER_VALIDATOR, TEE_VALIDATOR])], admin);
    const list = decode("validatorAllowlist", perp.VALIDATORS).validators as PublicKey[];
    expect(list.filter((k) => !k.equals(PublicKey.default)).map((k) => k.toBase58())).toEqual([ER_VALIDATOR.toBase58(), TEE_VALIDATOR.toBase58()]);
  });
  it("no account can be delegated before the list exists", async () => {
    await fails(send([ix.delegateAccount(alice.publicKey, 0, perp.traderPda(alice.publicKey), ER_VALIDATOR)], alice), "AccountNotInitialized");
  });
  it("delegate_account refuses an unlisted validator and none at all, for Trader, ErLedger and Position", async () => {
    await send([ix.setValidators(admin.publicKey, [ER_VALIDATOR, TEE_VALIDATOR])], admin);
    const w = alice.publicKey, id = new BN(nextId++);
    await send([ix.initPositionSlot(w, id)], alice);
    for (const [kind, pda] of [[0, perp.traderPda(w)], [1, perp.erLedgerPda(w)], [2, perp.positionPda(w, id)]] as const) {
      await fails(send([ix.delegateAccount(w, kind, pda, rogue, id)], alice), "ValidatorNotAllowed");
      await fails(send([ix.delegateAccount(w, kind, pda, null, id)], alice), "ValidatorNotAllowed");
    }
    await passesCheck(send([ix.delegateAccount(w, 0, perp.traderPda(w), ER_VALIDATOR)], alice));
  });
  it("the private-mode delegations are held to the same list", async () => {
    await send([ix.setValidators(admin.publicKey, [ER_VALIDATOR, TEE_VALIDATOR])], admin);
    await fails(send([pxi.delegatePrivateAccount(alice.publicKey, 0, rogue)], alice), "ValidatorNotAllowed");
    const seed = new Uint8Array(32).fill(7);
    await send([pxi.initPrivateSlot(alice.publicKey, seed)], alice);
    await fails(send([pxi.delegatePrivateSlot(alice.publicKey, seed, rogue)], alice), "ValidatorNotAllowed");
    await passesCheck(send([pxi.delegatePrivateAccount(alice.publicKey, 0, TEE_VALIDATOR)], alice));
  });
  it("removing a validator from the list stops new delegations to it", async () => {
    await send([ix.setValidators(admin.publicKey, [ER_VALIDATOR, TEE_VALIDATOR])], admin);
    await send([ix.setValidators(admin.publicKey, [TEE_VALIDATOR])], admin);
    await fails(send([ix.delegateAccount(alice.publicKey, 0, perp.traderPda(alice.publicKey), ER_VALIDATOR)], alice), "ValidatorNotAllowed");
  });
});
