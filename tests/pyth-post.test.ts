/** The Standard-mode posting builder (lib/pyth-post.ts): Hermes parsing, account swapping and the full
 *  post → consume → close transaction set built offline from a real signed update. */
import { describe, expect, it } from "vitest";
import { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import fixture from "./fixtures/pyth-push-v1.json";
import { MARKETS, PROGRAM_ID, getProgram, instructions, positionPda, qty, usd, px } from "@/lib/perp";
import { pythFeedAccount } from "@/lib/price-feeds";
import { buildPostedPriceTxs, consumerTxIndex, feedReplacements, fetchPythUpdates, hermesLatestUrl, parseHermesLatest, swapFeedAccounts } from "@/lib/pyth-post";
import { assembleVaa, decodeUpdates, encodeAccumulator, vaaChunks, type JsonTx } from "@/lib/pyth-relay";
import { BN } from "@coral-xyz/anchor";

const JUP = MARKETS.find((m) => m.symbol === "JUP")!;
const update = (() => {
  const u = decodeUpdates(fixture as unknown as JsonTx);
  const vaa = assembleVaa(vaaChunks([fixture as unknown as JsonTx], u[0].encodedVaa));
  return encodeAccumulator(vaa, [u.find((x) => x.feedId === JUP.feedId)!]).toString("base64");
})();

describe("Hermes response", () => {
  const body = { binary: { encoding: "base64", data: ["UE5BVQ=="] }, parsed: [{ id: JUP.feedId, price: { price: "41230000", expo: -8, publish_time: 1796540000 } }] };
  it("builds the latest-update URL", () => {
    expect(hermesLatestUrl([`0x${JUP.feedId}`])).toBe(`https://hermes.pyth.network/v2/updates/price/latest?ids[]=${JUP.feedId}&encoding=base64&parsed=true`);
  });
  it("parses updates and prices", () => {
    const h = parseHermesLatest(body, [JUP.feedId]);
    expect(h.updates).toEqual(["UE5BVQ=="]);
    expect(h.parsed[0]).toMatchObject({ id: JUP.feedId, publishTime: 1796540000, expo: -8, price: 41230000n });
  });
  it("rejects empty or missing feeds", () => {
    expect(() => parseHermesLatest({ binary: { encoding: "base64", data: [] } }, [JUP.feedId])).toThrow(/no price update/);
    expect(() => parseHermesLatest(body, ["ff".repeat(32)])).toThrow(/no update for feed/);
  });
});

describe("fetchPythUpdates", () => {
  it("returns the relay's updates and checks every feed is present", async () => {
    const ok = (async () => new Response(JSON.stringify({ updates: [{ feedId: JUP.feedId, update, publishTime: 1, price: 0.4, source: "mainnet-push-tx" }] }))) as unknown as typeof fetch;
    expect((await fetchPythUpdates([`0x${JUP.feedId}`], { fetch: ok }))[0].update).toBe(update);
    const missing = (async () => new Response(JSON.stringify({ updates: [] }))) as unknown as typeof fetch;
    await expect(fetchPythUpdates([JUP.feedId], { fetch: missing })).rejects.toThrow(/missing/);
    const err = (async () => new Response(JSON.stringify({ error: "No recent signed Pyth update" }), { status: 503 })) as unknown as typeof fetch;
    await expect(fetchPythUpdates([JUP.feedId], { fetch: err })).rejects.toThrow(/No recent/);
  });
});

describe("swapFeedAccounts", () => {
  it("replaces only the push account and keeps flags", () => {
    const push = pythFeedAccount(JUP.feedId), other = Keypair.generate().publicKey, posted = Keypair.generate().publicKey;
    const ix = new TransactionInstruction({ programId: PROGRAM_ID, data: Buffer.from([1]), keys: [{ pubkey: other, isSigner: true, isWritable: true }, { pubkey: push, isSigner: false, isWritable: false }] });
    const [out] = swapFeedAccounts([ix], feedReplacements([JUP.feedId], () => posted));
    expect(out.keys[0]).toEqual(ix.keys[0]);
    expect(out.keys[1]).toEqual({ pubkey: posted, isSigner: false, isWritable: false });
    expect(ix.keys[1].pubkey.equals(push)).toBe(true); // input untouched
  });
});

describe("buildPostedPriceTxs (offline, real signed update)", () => {
  it("posts, consumes with the posted account, closes, and fits in packet limits", async () => {
    const conn = new Connection("http://localhost:1");
    conn.getLatestBlockhash = (async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1 })) as never;
    conn.getMinimumBalanceForRentExemption = (async (n: number) => (n + 128) * 6960) as never;
    (conn as unknown as { _rpcRequest: unknown })._rpcRequest = async (m: string) => { throw new Error(`unexpected RPC ${m}`); };
    const owner = Keypair.generate().publicKey;
    const ix = instructions(getProgram(conn));
    const id = new BN(1);
    const open = await ix.open(owner, JUP, { id, long: true, size: qty(10), margin: usd(5), limit: px(1) });
    const txs = await buildPostedPriceTxs({ connection: conn, payer: owner, feedIds: [JUP.feedId], updates: [update], ixs: [open], microLamports: 1000 });
    expect(txs.length).toBeGreaterThanOrEqual(2);
    for (const { tx } of txs) {
      expect(tx.message.staticAccountKeys[0].equals(owner)).toBe(true); // payer
      expect(tx.serialize().length).toBeLessThanOrEqual(1232);
    }
    const i = consumerTxIndex(txs, PROGRAM_ID);
    const keys = txs[i].tx.message.staticAccountKeys;
    expect(keys.some((k) => k.equals(pythFeedAccount(JUP.feedId)))).toBe(false); // swapped out
    expect(keys.some((k) => k.equals(positionPda(owner, id)))).toBe(true);
    // The ephemeral price-update account signs the post tx and is referenced by the consumer tx.
    const signers = txs.flatMap((t) => t.signers.map((s) => s.publicKey.toBase58()));
    expect(keys.some((k) => signers.includes(k.toBase58()))).toBe(true);
    // Rent comes back: the receiver's close instruction is in the set.
    const receiver = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
    const closes = txs.slice(i).flatMap(({ tx }) => tx.message.compiledInstructions.filter((c) => tx.message.staticAccountKeys[c.programIdIndex].equals(receiver)));
    expect(closes.length).toBeGreaterThan(0);
  });
});
