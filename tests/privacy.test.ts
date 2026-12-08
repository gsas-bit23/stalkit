/** Private mode instructions in LiteSVM. The TEE itself (permissions, redaction) cannot run here;
 *  scripts/e2e-private.ts proves that part on devnet. This covers every on-chain rule around it. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import BN from "bn.js";
import { AccountLayout } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import * as perp from "../lib/perp";
import { DEFAULT_MAX_AGE as MAX_PRICE_AGE, encodePrice, priceInstruction, type SignedPrice } from "../lib/oracle";
import { MARKETS, qty, usd, type PositionRef } from "../lib/perp";
import { erOpenPrivate, MAX_VIEWERS, PERMISSION_PROGRAM_ID, permissionPda, privacyInstructions, PRIVACY_CONFIG, privateSlots, slotSecretFromSignature, type PrivateSlot } from "../lib/privacy/program";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const [SOL] = MARKETS;
const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
// These suites exercise the server-signed price path, which the program now only accepts for SignedDemo
// markets (the PRIVTEST liquidation demo). Trustless Pyth / Lazer prices are tested in tests/oracle-trustless.test.ts.
const addMarketAs = ix.addMarket;
ix.addMarket = (admin, m) => addMarketAs(admin, { ...m, oracle: m.oracle ?? "signed-demo" });
const px = privacyInstructions(program);
let svm: LiteSVM;
let signer: Keypair, admin: Keypair, alice: Keypair, bob: Keypair, agent: Keypair, keeper: Keypair;
let slots: PrivateSlot[];

const time = () => Number(svm.getClock().unixTimestamp);
let latest: Record<string, SignedPrice> = {};
function setPrice(price: number) {
  const f = { market: SOL.address, feed_id: SOL.feedId, price: `${Math.round(price * 1e8)}`, conf: "0", expo: -8, publish_time: time() };
  latest[SOL.address] = { ...f, symbol: SOL.symbol, signer: signer.publicKey.toBase58(), signature: bs58.encode(nacl.sign.detached(encodePrice(f), signer.secretKey)) };
}
type Ixs = (Promise<TransactionInstruction> | TransactionInstruction)[];
async function send(ixs: Ixs, ...signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const priced = all.some((i) => i.keys.some((k) => k.pubkey.equals(SYSVAR_INSTRUCTIONS_PUBKEY)));
  svm.expireBlockhash();
  const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: svm.latestBlockhash() as string });
  tx.add(...(priced ? [priceInstruction(latest[SOL.address])] : []), ...all);
  tx.sign(...signers);
  const r = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as never);
  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") + r.err());
}
const fails = (p: Promise<unknown>, code: string) => expect(p).rejects.toThrow(code);
const raw = (k: PublicKey) => { const a = svm.getAccount(address(k.toBase58())); return a.exists ? a : null; };
const data = (k: PublicKey) => Buffer.from(raw(k)!.data);
const traderOf = (w: Keypair) => program.coder.accounts.decode("trader", data(perp.traderPda(w.publicKey)));
const ledgerOf = (w: Keypair) => program.coder.accounts.decode("erLedger", data(perp.erLedgerPda(w.publicKey)));
const slotOf = (s: PrivateSlot) => program.coder.accounts.decode("position", data(s.address));
const free = (w: Keypair) => traderOf(w).collateral.toNumber() / 1e6;
const ref = (s: PrivateSlot): PositionRef => ({ address: s.address.toBase58(), market: SOL.address });
/** Pretend the ER created the ledger's permission, which is how the program recognises a private session. */
function markPrivate(w: Keypair) {
  svm.setAccount({ address: address(permissionPda(perp.erLedgerPda(w.publicKey)).toBase58()), data: new Uint8Array(100), executable: false, lamports: lamports(1_000_000n), programAddress: address(PERMISSION_PROGRAM_ID.toBase58()), space: 100n });
}

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  svm.addProgramFromFile(address("Magic11111111111111111111111111111111111111"), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  latest = {};
  [signer, admin, alice, bob, agent, keeper] = Array.from({ length: 6 }, () => Keypair.generate());
  for (const k of [admin, alice, bob, agent, keeper]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  setPrice(100);
  await send([ix.initProtocol(admin.publicKey, 60, 60), ix.setOracle(admin.publicKey, signer.publicKey, MAX_PRICE_AGE), ix.addMarket(admin.publicKey, SOL)], admin);
  for (const w of [alice, bob]) {
    await send([ix.initTrader(w.publicKey, w.publicKey), ix.createTokenAccount(w.publicKey), ix.faucet(w.publicKey), ix.deposit(w.publicKey, usd(1000)), ix.initErLedger(w.publicKey), ix.reserveEr(w.publicKey, SOL.address, usd(2000), usd(2000))], w);
  }
  await send([px.setKeeper(admin.publicKey, keeper.publicKey)], admin);
  slots = privateSlots(alice.publicKey, slotSecretFromSignature(nacl.sign.detached(Buffer.from("test"), alice.secretKey)), 2);
  // The session key pays for the slots on Solana, so the owner's wallet never signs or pays for them.
  await send([px.initPrivateSlot(agent.publicKey, slots[0].seed), px.initPrivateSlot(agent.publicKey, slots[1].seed)], agent);
});

describe("private mode", () => {
  it("only the admin sets the keeper", async () => {
    expect(program.coder.accounts.decode("privacyConfig", data(PRIVACY_CONFIG)).keeper.equals(keeper.publicKey)).toBe(true);
    await fails(send([px.setKeeper(bob.publicKey, bob.publicKey)], bob), "ConstraintHasOne");
  });
  it("replacing the keeper (who sees new private accounts) waits ADMIN_DELAY", async () => {
    await fails(send([px.setKeeper(admin.publicKey, bob.publicKey)], admin), "NeedsTimelock");
    const swap = perp.adminChange.keeper(bob.publicKey);
    await send([ix.proposeChange(admin.publicKey, swap)], admin);
    await fails(send([ix.applyChange(admin.publicKey, swap)], bob), "Timelocked");
    { const c = svm.getClock(); c.unixTimestamp += BigInt(perp.ADMIN_DELAY); svm.setClock(c); }
    await send([ix.applyChange(admin.publicKey, swap)], bob);
    expect(program.coder.accounts.decode("privacyConfig", data(PRIVACY_CONFIG)).keeper.equals(bob.publicKey)).toBe(true);
  });

  it("a private slot on Solana holds nothing that points to the owner", async () => {
    const a = raw(slots[0].address)!;
    expect(Number(a.space)).toBe(8 + 145 + 33);
    expect(slotOf(slots[0]).owner.equals(PublicKey.default)).toBe(true);
    expect(data(slots[0].address).includes(Buffer.from(alice.publicKey.toBytes()))).toBe(false);
    // Nobody can pre-create the same address under a different layout.
    await fails(send([px.initPrivateSlot(bob.publicKey, slots[0].seed)], bob), "already in use");
  });

  it("only the owner (or their session key) can claim, and only with the right nonce", async () => {
    const wrong = { ...slots[0], nonce: slots[1].nonce };
    await fails(send([px.claimSlot(alice.publicKey, alice.publicKey, wrong)], alice), "Unauthorized");
    await fails(send([px.claimSlot(bob.publicKey, bob.publicKey, slots[0])], bob), "Unauthorized");
    await fails(send([px.claimSlot(bob.publicKey, alice.publicKey, slots[0])], bob), "Unauthorized");
    await fails(send([px.claimSlot(agent.publicKey, alice.publicKey, slots[0], true)], agent), "AccountNotInitialized");
    await send([ix.approveAgent(alice.publicKey, agent.publicKey, time() + 3600)], alice);
    await send([px.claimSlot(agent.publicKey, alice.publicKey, slots[0], true)], agent);
    await send([px.claimSlot(alice.publicKey, alice.publicKey, slots[1])], alice);
    expect(slotOf(slots[0]).owner.equals(alice.publicKey)).toBe(true);
    expect(slotOf(slots[1]).owner.equals(alice.publicKey)).toBe(true);
  });

  it("trades in a claimed private slot; nobody else can use it", async () => {
    const open = (who: Keypair, s: PrivateSlot, owner = alice) => erOpenPrivate(program, who.publicKey, owner.publicKey, SOL, s.address, { long: true, size: qty(10), margin: usd(200) });
    await fails(send([open(alice, slots[0])], alice), "Unauthorized"); // not claimed yet
    await send([px.claimSlot(alice.publicKey, alice.publicKey, slots[0])], alice);
    await fails(send([open(bob, slots[0], bob)], bob), "Unauthorized");
    await send([open(alice, slots[0])], alice);
    expect(slotOf(slots[0]).size.toNumber()).toBe(10e9);
    await send([ix.addMargin(alice.publicKey, ref(slots[0]), usd(50)), ix.removeMargin(alice.publicKey, ref(slots[0]), usd(50))], alice);
    setPrice(110);
    await send([ix.erClose(alice.publicKey, alice.publicKey, ref(slots[0]))], alice);
    const p = slotOf(slots[0]);
    expect(p.size.toNumber()).toBe(0);
    expect(p.owner.equals(alice.publicKey)).toBe(true); // reusable in the session
    expect(free(alice)).toBeCloseTo(1097.9, 1);
  });

  it("er_liquidate: anyone liquidates unhealthy positions, gets the fee, and the books still balance", async () => {
    await send([ix.initTrader(keeper.publicKey, keeper.publicKey)], keeper);
    await send([px.claimSlot(alice.publicKey, alice.publicKey, slots[0])], alice);
    await send([erOpenPrivate(program, alice.publicKey, alice.publicKey, SOL, slots[0].address, { long: true, size: qty(10), margin: usd(110) })], alice);
    await fails(send([px.erLiquidate(keeper.publicKey, alice.publicKey, ref(slots[0]))], keeper), "NotLiquidatable");
    setPrice(90); // equity 10 < 5% of 900
    // Blind guesses fail exactly like a healthy position: wrong owner, empty slot.
    await fails(send([px.erLiquidate(keeper.publicKey, bob.publicKey, ref(slots[0]))], keeper), "NotLiquidatable");
    await fails(send([px.erLiquidate(keeper.publicKey, alice.publicKey, ref(slots[1]))], keeper), "NotLiquidatable");
    await fails(send([px.erLiquidate(alice.publicKey, alice.publicKey, ref(slots[0]))], alice), "Unauthorized");
    await send([px.erLiquidate(keeper.publicKey, alice.publicKey, ref(slots[0]))], keeper);
    expect(slotOf(slots[0]).size.toNumber()).toBe(0);
    const d = ledgerOf(alice).deltas.find((x: { market: PublicKey }) => x.market.toBase58() === SOL.address);
    expect(d.oiLongDelta.toNumber()).toBe(0);
    // 110 margin - 100 loss - 4.5 fee = 5.5 back; 1 open fee + 100 loss to the pool; 4.5 fee to the liquidator
    expect(free(alice)).toBeCloseTo(1000 - 111 + 5.5, 4);
    expect(free(keeper)).toBeCloseTo(4.5, 4);
    expect(d.poolDelta.toNumber()).toBe(101_000_000);
    await send([ix.settleErMarket(alice.publicKey, SOL.address), ix.settleErMarket(bob.publicKey, SOL.address)], bob); // both reserved SOL
    const vault = Number(AccountLayout.decode(data(perp.VAULT)).amount);
    const pool = program.coder.accounts.decode("market", data(new PublicKey(SOL.address))).pool.toNumber();
    expect(vault).toBe(traderOf(alice).collateral.toNumber() + traderOf(bob).collateral.toNumber() + traderOf(keeper).collateral.toNumber() + pool);
  });

  it("never commits an open private position, and a private session never snapshots", async () => {
    await send([px.claimSlot(alice.publicKey, alice.publicKey, slots[0])], alice);
    await send([erOpenPrivate(program, alice.publicKey, alice.publicKey, SOL, slots[0].address, { long: false, size: qty(5), margin: usd(100) })], alice);
    await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [ref(slots[0])], true)], alice), "PrivatePositionOpen");
    await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [ref(slots[0])], false)], alice), "PrivatePositionOpen");
    await fails(send([ix.undelegatePosition(alice.publicKey, ref(slots[0]))], alice), "PrivatePositionOpen");
    markPrivate(alice);
    await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [], false)], alice), "PrivateSession");
    // Even without passing the slot, the ledger shows open interest, so the session cannot leave.
    await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [], true)], alice), "PrivatePositionOpen");
    await send([ix.erClose(alice.publicKey, alice.publicKey, ref(slots[0]))], alice);
    // Closed: the guard lets it through to MagicBlock's commit (which LiteSVM cannot run).
    const err = await send([ix.commitEr(alice.publicKey, alice.publicKey, [ref(slots[0])], true)], alice).then(() => "", (e: Error) => e.message);
    expect(err).not.toMatch(/PrivatePositionOpen|PrivateSession|Unauthorized/);
  });

  it("a private position can't be sent, not even to the backup", async () => {
    await send([px.claimSlot(alice.publicKey, alice.publicKey, slots[0])], alice);
    await send([erOpenPrivate(program, alice.publicKey, alice.publicKey, SOL, slots[0].address, { long: true, size: qty(5), margin: usd(100) })], alice);
    await fails(send([ix.proposeTransfer(alice.publicKey, ref(slots[0]), bob.publicKey, "er")], alice), "PrivateNoTransfer");
    await send([ix.setBackup(alice.publicKey, bob.publicKey)], alice);
    await fails(send([ix.proposeTransfer(alice.publicKey, ref(slots[0]), bob.publicKey, "er")], alice), "PrivateNoTransfer");
    expect(slotOf(slots[0]).owner.equals(alice.publicKey)).toBe(true);
  });

  it("commit_er only carries the caller's own positions", async () => {
    const id = new BN(2_000_000);
    await send([ix.initPositionSlot(bob.publicKey, id)], bob);
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    const bobSlot = { address: perp.positionPda(bob.publicKey, id).toBase58(), market: SOL.address };
    const aliceSlot = { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address };
    // Someone else's position, or someone else's trader account, cannot be committed or pulled out of the rollup.
    for (const undelegate of [false, true]) {
      await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [bobSlot], undelegate)], alice), "Unauthorized");
      await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [aliceSlot, bobSlot], undelegate)], alice), "Unauthorized");
      await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [{ address: perp.traderPda(bob.publicKey).toBase58(), market: SOL.address }], undelegate)], alice), "AccountDiscriminatorMismatch");
    }
    // An unclaimed private slot is nobody's yet.
    await fails(send([ix.commitEr(alice.publicKey, alice.publicKey, [ref(slots[1])], true)], alice), "Unauthorized");
    // Her own slot passes the guards (MagicBlock's commit itself cannot run in LiteSVM).
    const err = await send([ix.commitEr(alice.publicKey, alice.publicKey, [aliceSlot], true)], alice).then(() => "", (e: Error) => e.message);
    expect(err).not.toMatch(/Unauthorized|AccountDiscriminatorMismatch|PrivatePositionOpen|PrivateSession/);
  });

  it("er_set_privacy checks the signer and the viewer cap before touching permissions", async () => {
    const viewers = Array.from({ length: MAX_VIEWERS + 1 }, () => Keypair.generate().publicKey);
    await fails(send([px.setPrivacy(bob.publicKey, alice.publicKey, [perp.traderPda(alice.publicKey)], [])], bob), "Unauthorized");
    await fails(send([px.setPrivacy(alice.publicKey, alice.publicKey, [perp.traderPda(alice.publicKey)], viewers)], alice), "TooManyViewers");
    // A slot that alice has not claimed is not hers to permission.
    await fails(send([px.setPrivacy(alice.publicKey, alice.publicKey, [slots[0].address], [])], alice), "Unauthorized");
    // Bob's ledger is not alice's.
    await fails(send([px.setPrivacy(alice.publicKey, alice.publicKey, [perp.erLedgerPda(bob.publicKey)], [])], alice), "Unauthorized");
  });

  it("the public ER path is unchanged: wallet-seeded slots still open without a claim", async () => {
    const id = new BN(1_000_000);
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    await send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(1), margin: usd(20) })], alice);
    await fails(send([ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(1), margin: usd(20) })], alice), "SlotInUse");
    await send([ix.erClose(alice.publicKey, alice.publicKey, { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address })], alice);
    // Bob cannot reuse alice's wallet-seeded slot.
    await fails(send([erOpenPrivate(program, bob.publicKey, bob.publicKey, SOL, perp.positionPda(alice.publicKey, id), { long: true, size: qty(1), margin: usd(20) })], bob), "Unauthorized");
  });
});
