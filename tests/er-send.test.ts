/** The app's rollup send loop (`sendErTransaction`) against the real compiled program (LiteSVM): a trade sent with
 *  a stale price is refused with StalePrice, the loop waits for a fresh price and resends once, and the trade
 *  lands; a repeated transaction is re-signed with a new blockhash instead of being read as already confirmed. */
import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import BN from "bn.js";
import bs58 from "bs58";
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import * as perp from "../lib/perp";
import { lazerFeedAccount, MAGICBLOCK_ORACLE, PRICE_UPDATE_V2, PRICE_UPDATE_V3, PYTH_RECEIVER, pythFeedAccount } from "../lib/price-feeds";
import { MARKETS, qty, usd } from "../lib/perp";
import { sendErTransaction, type ErBlockhash } from "../lib/er";

const SO = "target/deploy/solperp.so";
if (!existsSync(SO)) throw new Error("run `anchor build` first");
const [SOL] = MARKETS;
const program = perp.getProgram(new Connection("http://localhost:1"));
const ix = perp.instructions(program);
let svm: LiteSVM, admin: Keypair, alice: Keypair;

const time = () => Number(svm.getClock().unixTimestamp);
function put(key: PublicKey, owner: PublicKey, data: Buffer) {
  svm.setAccount({ address: address(key.toBase58()), data: new Uint8Array(data), executable: false, lamports: lamports(10_000_000n), programAddress: address(owner.toBase58()), space: BigInt(data.length) });
}
function feed(price: number, feedId: string, disc: Buffer, expo: number, age: number) {
  const d = Buffer.alloc(134);
  disc.copy(d, 0);
  d[40] = 1;
  Buffer.from(feedId, "hex").copy(d, 41);
  d.writeBigInt64LE(BigInt(Math.round(price * 1e8)), 73);
  d.writeInt32LE(expo, 89);
  d.writeBigInt64LE(BigInt(time() - age), 93);
  return d;
}
/** MagicBlock's Lazer feed for SOL, `age` seconds old (the program accepts at most 10 s). */
const setLazer = (price: number, age = 0) => put(lazerFeedAccount(SOL.lazerId!), MAGICBLOCK_ORACLE, feed(price, "00".repeat(32), PRICE_UPDATE_V3, 8, age));

async function send(ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  svm.expireBlockhash();
  const tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: svm.latestBlockhash() as string }).add(...(await Promise.all(ixs)));
  tx.sign(...signers);
  const r = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()) as never);
  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join("\n") + r.err());
}

/** A rollup RPC over LiteSVM, answering the way MagicBlock's does: a failed transaction's status carries
 *  `{"InstructionError":[i,{"Custom":code}]}`, a copy of a transaction already seen is dropped, and there is no
 *  websocket (confirmation comes from status polling, as on the private TEE). */
function rollup() {
  const statuses = new Map<string, unknown>();
  const sends: string[] = [];
  const conn = {
    async sendRawTransaction(raw: Buffer | Uint8Array) {
      const sig = bs58.encode(Transaction.from(Buffer.from(raw)).signature!);
      sends.push(sig);
      if (statuses.has(sig)) return sig;
      const r = svm.sendTransaction(getTransactionDecoder().decode(raw) as never);
      if (r instanceof FailedTransactionMetadata) {
        const hex = /custom program error: 0x([0-9a-f]+)/.exec(r.meta().logs().join("\n"))?.[1];
        statuses.set(sig, hex ? { InstructionError: [0, { Custom: parseInt(hex, 16) }] } : String(r.err()));
      } else statuses.set(sig, null);
      return sig;
    },
    async getSignatureStatuses(sigs: string[]) {
      return { value: sigs.map((s) => (statuses.has(s) ? { confirmationStatus: "confirmed", err: statuses.get(s) } : null)) };
    },
    onSignature() { throw new Error("no signature notifications"); },
    async removeSignatureListener() {},
  } as unknown as Connection;
  return { conn, sends };
}

let forced = 0;
/** The app's blockhash cache: the same blockhash until asked for a new one. */
const blockhash = async (force: boolean): Promise<ErBlockhash> => {
  if (force) { forced++; svm.expireBlockhash(); }
  return { blockhash: svm.latestBlockhash() as string, lastValidBlockHeight: 1_000_000 };
};

beforeEach(async () => {
  svm = new LiteSVM();
  svm.addProgramFromFile(address(perp.PROGRAM_ID.toBase58()), SO);
  const c = svm.getClock(); c.unixTimestamp = 1_800_000_000n; svm.setClock(c);
  [admin, alice] = [Keypair.generate(), Keypair.generate()];
  for (const k of [admin, alice]) svm.airdrop(address(k.publicKey.toBase58()), lamports(10_000_000_000n));
  await send([ix.initProtocol(admin.publicKey, 60, 60), ix.setOracle(admin.publicKey, Keypair.generate().publicKey, 75)], admin);
  await send([ix.addMarket(admin.publicKey, SOL), ix.setLazerFeed(admin.publicKey, SOL)], admin);
  await send([ix.initTrader(alice.publicKey, alice.publicKey), ix.createTokenAccount(alice.publicKey), ix.faucet(alice.publicKey), ix.deposit(alice.publicKey, usd(1000)), ix.initErLedger(alice.publicKey)], alice);
  put(pythFeedAccount(SOL.feedId), PYTH_RECEIVER, feed(100, SOL.feedId, PRICE_UPDATE_V2, -8, 0));
  await send([ix.reserveEr(alice.publicKey, SOL.address, usd(500), usd(0))], alice);
  forced = 0;
});

async function openTx(id: BN) {
  await send([ix.initPositionSlot(alice.publicKey, id)], alice);
  const open = await ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(1), margin: usd(20) });
  return (bh: ErBlockhash) => {
    const tx = new Transaction({ feePayer: alice.publicKey, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }).add(open);
    tx.sign(alice);
    return Promise.resolve(tx);
  };
}
const position = (id: BN) => program.coder.accounts.decode("position", Buffer.from((svm.getAccount(address(perp.positionPda(alice.publicKey, id).toBase58())) as { data: Uint8Array }).data));

describe("rollup send loop against the program", () => {
  it("a stale price is refused, then the loop waits for a fresh one and the trade lands on the one resend", async () => {
    setLazer(100, 30); // 30 s old: the program refuses it
    const id = new BN(7);
    const sign = await openTx(id);
    const { conn, sends } = rollup();
    let waited = 0;
    const r = await sendErTransaction({ conn, sign, blockhash, sent: new Set(), priced: true, pollMs: 5, waitFresh: async () => { waited++; setLazer(101); } });
    expect(r.retried).toBe(true);
    expect([waited, forced, sends.length]).toEqual([1, 1, 2]);
    expect(position(id).size.toString()).toBe(qty(1).toString());
  });

  it("does not resend when the price is still stale after waiting (one resend only)", async () => {
    setLazer(100, 30);
    const sign = await openTx(new BN(8));
    const { conn, sends } = rollup();
    await expect(sendErTransaction({ conn, sign, blockhash, sent: new Set(), priced: true, pollMs: 5, waitFresh: async () => {} }))
      .rejects.toThrow(/"Custom":6001/);
    expect(sends.length).toBe(2);
  });

  it("an unpriced instruction that fails is not retried", async () => {
    setLazer(100, 30);
    const sign = await openTx(new BN(9));
    const { conn, sends } = rollup();
    await expect(sendErTransaction({ conn, sign, blockhash, sent: new Set(), priced: false, pollMs: 5, waitFresh: async () => { throw new Error("must not wait"); } }))
      .rejects.toThrow(/"Custom":6001/);
    expect(sends.length).toBe(1);
  });

  it("closing the same slot twice inside one blockhash re-signs instead of reading the old confirmation", async () => {
    setLazer(100);
    const id = new BN(10), slot = { address: perp.positionPda(alice.publicKey, id).toBase58(), market: SOL.address };
    const sent = new Set<string>();
    let cached: ErBlockhash | null = null; // the app keeps one blockhash for ~15 s
    const cache = async (force: boolean) => (cached = !cached || force ? await blockhash(force) : cached);
    const { conn } = rollup();
    const go = (sign: (bh: ErBlockhash) => Promise<Transaction>) => sendErTransaction({ conn, sign, blockhash: cache, sent, priced: true, pollMs: 5, waitFresh: async () => {} });
    const close = await ix.erClose(alice.publicKey, alice.publicKey, slot);
    const signClose = (bh: ErBlockhash) => { const tx = new Transaction({ feePayer: alice.publicKey, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }).add(close); tx.sign(alice); return Promise.resolve(tx); };
    const signOpen = (size: number) => async (bh: ErBlockhash) => {
      const i = await ix.erOpen(alice.publicKey, alice.publicKey, SOL, { id, long: true, size: qty(size), margin: usd(20) });
      const tx = new Transaction({ feePayer: alice.publicKey, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }).add(i); tx.sign(alice); return tx;
    };
    await send([ix.initPositionSlot(alice.publicKey, id)], alice);
    await go(signOpen(1));
    const first = await go(signClose);
    await go(signOpen(1.5)); // reopen in the same slot (other size: a different transaction)
    expect(position(id).size.toString()).toBe(qty(1.5).toString());
    forced = 0;
    const second = await go(signClose); // byte-identical to the first close until re-signed
    expect(second.sig).not.toBe(first.sig);
    expect(forced).toBe(1);
    expect(position(id).size.toString()).toBe("0"); // really closed, not just reported
  });
});
