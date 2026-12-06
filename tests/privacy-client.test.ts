import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { MAX_VIEWERS, privateSlots, slotSeed, TEE_VALIDATOR } from "@/lib/privacy/program";
import { viewersFor } from "@/lib/privacy/viewers";
import { venueFromRecord } from "@/lib/privacy/venue";
import { ER_VALIDATOR } from "@/lib/er";
import { redactTokens } from "@/lib/private-er";

const w = (n: number) => Keypair.fromSeed(new Uint8Array(32).fill(n)).publicKey.toBase58();

describe("private slots", () => {
  it("seed = sha256(owner || nonce), matching the program", () => {
    const owner = Keypair.generate().publicKey, nonce = new Uint8Array(32).fill(7);
    expect(Buffer.from(slotSeed(owner, nonce)).toString("hex")).toBe(createHash("sha256").update(Buffer.concat([owner.toBuffer(), Buffer.from(nonce)])).digest("hex"));
  });
  it("is deterministic per wallet and secret, different across wallets, and not wallet-derivable", () => {
    const a = Keypair.generate().publicKey, b = Keypair.generate().publicKey, s = new Uint8Array(32).fill(1);
    const sa = privateSlots(a, s).map((x) => x.address.toBase58());
    expect(privateSlots(a, s).map((x) => x.address.toBase58())).toEqual(sa);
    expect(new Set(sa).size).toBe(sa.length);
    expect(privateSlots(b, s).map((x) => x.address.toBase58())).not.toEqual(sa);
    expect(privateSlots(a, new Uint8Array(32).fill(2)).map((x) => x.address.toBase58())).not.toEqual(sa);
  });
});

describe("social visibility -> on-chain viewers", () => {
  const audience = { followers: [w(1), w(2), w(3)], following: [w(4)] };
  it("private reveals to nobody, even chosen viewers", () => expect(viewersFor("private", audience, [w(9)], w(0))).toEqual([]));
  it("followers and public use chosen viewers first, then followers", () => {
    expect(viewersFor("followers", audience, [w(9)], w(0))).toEqual([w(9), w(1), w(2), w(3)]);
    expect(viewersFor("public", audience, [], w(0))).toEqual([w(1), w(2), w(3)]);
  });
  it("following uses the people you follow", () => expect(viewersFor("following", audience, [], w(0))).toEqual([w(4)]));
  it("dedupes, drops self, caps at MAX_VIEWERS", () => {
    const many = Array.from({ length: 20 }, (_, i) => w(i + 10));
    const v = viewersFor("followers", { followers: [w(0), ...many], following: [] }, [many[0]], w(0));
    expect(v).toHaveLength(MAX_VIEWERS);
    expect(v).not.toContain(w(0));
    expect(new Set(v).size).toBe(v.length);
  });
});

describe("venue + redaction", () => {
  const rec = (k: PublicKey) => { const d = new Uint8Array(96); d.set(k.toBytes(), 8); return d; };
  it("reads the validator from the delegation record", () => {
    expect(venueFromRecord(rec(TEE_VALIDATOR))).toBe("private");
    expect(venueFromRecord(rec(ER_VALIDATOR))).toBe("fast");
    expect(venueFromRecord(null)).toBe(null);
  });
  it("never prints a token", () => expect(redactTokens("https://devnet-tee.magicblock.app?token=abc.DEF-123_x")).toBe("https://devnet-tee.magicblock.app?token=<TOKEN>"));
});
