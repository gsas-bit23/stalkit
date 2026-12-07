/** Rebuilding Hermes-format Pyth updates from mainnet push-oracle txs (lib/pyth-relay.ts).
 *  Fixture: a real mainnet v1 tx (JUP + 5 other feeds) with init/write/verify/update/close in one tx. */
import { describe, expect, it } from "vitest";
import bs58 from "bs58";
import { keccak_256 } from "@noble/hashes/sha3.js";
import fixture from "./fixtures/pyth-push-v1.json";
import { assembleVaa, decodeUpdates, encodeAccumulator, INIT_ENCODED_VAA, parsePriceMessage, readUpdateAccount, vaaChunks, WORMHOLE_RECEIVER, WRITE_ENCODED_VAA, type JsonTx } from "@/lib/pyth-relay";

const tx = fixture as unknown as JsonTx;
const JUP = "0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996";
const k160 = (b: Uint8Array) => Buffer.from(keccak_256(b)).subarray(0, 20);
/** Same check as the Pyth receiver: leaf = H(0‖msg), node = H(1‖min‖max), root is the last 20 bytes of the AUWV payload. */
function merkleOk(vaa: Buffer, message: Buffer, proof: Buffer[]) {
  let h = k160(Buffer.concat([Buffer.from([0]), message]));
  for (const p of proof) { const [a, b] = Buffer.compare(h, p) <= 0 ? [h, p] : [p, h]; h = k160(Buffer.concat([Buffer.from([1]), a, b])); }
  return h.equals(vaa.subarray(vaa.length - 20));
}

describe("decodeUpdates", () => {
  it("finds every update_price_feed in a real mainnet tx", () => {
    const u = decodeUpdates(tx);
    expect(u.length).toBe(6);
    const jup = u.find((x) => x.feedId === JUP)!;
    expect(jup).toBeTruthy();
    expect(jup.proof.every((p) => p.length === 20)).toBe(true);
    expect(jup.publishTime).toBeGreaterThan(1_790_000_000);
    expect(jup.publishTime).toBeLessThanOrEqual(fixture.blockTime);
    expect(jup.sig).toBe(fixture.transaction.signatures[0]);
  });
  it("ignores failed txs", () => {
    expect(decodeUpdates({ ...tx, meta: { err: { InstructionError: [0, "x"] } } })).toEqual([]);
  });
  it("ignores non-push reader txs that only reference the price feed", () => {
    const readerTx: JsonTx = {
      transaction: {
        signatures: ["readerSig"],
        message: { accountKeys: ["11111111111111111111111111111111"], instructions: [{ programIdIndex: 0, accounts: [0], data: bs58.encode(Buffer.from([1, 2, 3])) }] },
      },
      meta: { err: null },
    };
    expect(decodeUpdates(readerTx)).toEqual([]);
  });
  it("parses the price message (type 0, big endian)", () => {
    const jup = decodeUpdates(tx).find((x) => x.feedId === JUP)!;
    const p = parsePriceMessage(jup.message);
    expect(p.feedId).toBe(JUP);
    expect(p.expo).toBe(-8);
    expect(p.price > 0n && p.conf >= 0n).toBe(true);
    expect(() => parsePriceMessage(Buffer.concat([Buffer.from([1]), jup.message.subarray(1)]))).toThrow();
  });
});

describe("rebuild → Hermes format", () => {
  it("assembles the VAA, whose Merkle root proves every update, and round-trips through the SDK parser", () => {
    const updates = decodeUpdates(tx);
    const vaa = assembleVaa(vaaChunks([tx], updates[0].encodedVaa));
    for (const u of updates) expect(merkleOk(vaa, u.message, u.proof)).toBe(true);
    const jup = updates.find((x) => x.feedId === JUP)!;
    const acc = encodeAccumulator(vaa, [jup]);
    // Hermes layout: "PNAU" 1 0, trailing 0, proof type 0, u16 VAA len, VAA, u8 n, (u16 len, msg, u8 n, 20-byte nodes)…
    expect(acc.subarray(0, 8).toString("hex")).toBe(Buffer.concat([Buffer.from("PNAU"), Buffer.from([1, 0, 0, 0])]).toString("hex"));
    let o = 8; const vl = acc.readUInt16BE(o); o += 2;
    expect(acc.subarray(o, o + vl).equals(vaa)).toBe(true); o += vl;
    expect(acc[o++]).toBe(1);
    const ml = acc.readUInt16BE(o); o += 2;
    expect(acc.subarray(o, o + ml).equals(jup.message)).toBe(true); o += ml;
    expect(acc[o++]).toBe(jup.proof.length);
    expect(o + 20 * jup.proof.length).toBe(acc.length);
  });
});

describe("vaaChunks with a reused encoded-VAA account", () => {
  const A = "11111111111111111111111111111112", ACC = "Acc1111111111111111111111111111111111111111";
  const ix = (d: Buffer) => ({ programIdIndex: 0, accounts: [1, 2], data: bs58.encode(d) });
  const write = (index: number, data: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32LE(index); h.writeUInt32LE(data.length, 4); return ix(Buffer.concat([WRITE_ENCODED_VAA, h, data])); };
  const mk = (ixs: ReturnType<typeof ix>[]): JsonTx => ({ transaction: { signatures: ["s"], message: { accountKeys: [WORMHOLE_RECEIVER, A, ACC], instructions: ixs } }, meta: { err: null } });

  it("keeps the newest write per index and stops at the account's init", () => {
    const newest = mk([write(0, Buffer.from("new0"))]);
    const initTx = mk([ix(INIT_ENCODED_VAA), write(0, Buffer.from("mid0")), write(4, Buffer.from("mid4"))]);
    const ancient = mk([write(8, Buffer.from("old8"))]);
    const c = vaaChunks([newest, initTx, ancient], ACC).sort((a, b) => a.index - b.index);
    expect(c.map((x) => [x.index, x.data.toString()])).toEqual([[0, "new0"], [4, "mid4"]]);
  });
  it("assembleVaa rejects gaps and non-Pyth payloads", () => {
    expect(() => assembleVaa([{ index: 0, data: Buffer.alloc(10, 1) }, { index: 20, data: Buffer.alloc(4) }])).toThrow(/gap/);
    expect(() => assembleVaa([{ index: 0, data: Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 0]), Buffer.alloc(100)]) }])).toThrow(/accumulator/);
  });
});

describe("readUpdateAccount", () => {
  // Pyth's sponsored SOL/USD account on mainnet (7UVimf…), read 2026-12-08.
  const SOL = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
  const real = Buffer.from("IvEjY51+9M1gMUcENA3t3zcf1CRyFI8kjp0abRpesqw6zYt/1dayQwHvDYtv2izrpB2hXUCV0do5Kg0vjtDGx7wPTPrIwoC1bZJ7q2IBAAAAepsYAAAAAAD4////PR0XawAAAAA8HRdrAAAAACBbmGMBAAAAJxUVAAAAAABn1YgcAAAAAAA=", "base64");
  it("reads feed, publish time and the slot that wrote a real account", () => {
    expect(readUpdateAccount(real)).toEqual({ feedId: SOL, publishTime: 1796676925, postedSlot: 478729575 });
  });
  it("handles Partial verification (one extra byte before the message)", () => {
    const partial = Buffer.concat([real.subarray(0, 40), Buffer.from([0, 13]), real.subarray(41, 133)]);
    expect(readUpdateAccount(partial)).toEqual({ feedId: SOL, publishTime: 1796676925, postedSlot: 478729575 });
  });
  it("rejects other accounts and short data", () => {
    const wrong = Buffer.from(real); wrong[0] ^= 1;
    expect(readUpdateAccount(wrong)).toBeNull();
    expect(readUpdateAccount(real.subarray(0, 100))).toBeNull();
    const badLevel = Buffer.from(real); badLevel[40] = 7;
    expect(readUpdateAccount(badLevel)).toBeNull();
  });
});
