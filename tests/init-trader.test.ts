import { Keypair, SystemProgram, type AccountInfo } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { dropExistingInits, getProgram, instructions, traderPda } from "@/lib/perp";
import { Connection } from "@solana/web3.js";

const ix = instructions(getProgram(new Connection("http://127.0.0.1:8899")));
const fake = (exists: boolean) => ({
  getMultipleAccountsInfo: async (keys: unknown[]) => keys.map(() => (exists ? ({} as AccountInfo<Buffer>) : null)),
});

describe("dropExistingInits (app sends before the trader account has loaded)", () => {
  it("drops init_trader when the account already exists, keeps the rest", async () => {
    const me = Keypair.generate().publicKey;
    const init = await ix.initTrader(me, me);
    expect(init.keys[2].pubkey.equals(traderPda(me))).toBe(true);
    const other = SystemProgram.transfer({ fromPubkey: me, toPubkey: me, lamports: 1 });
    expect(await dropExistingInits(fake(true), [init, other])).toEqual([other]);
  });

  it("keeps init_trader for a new wallet", async () => {
    const me = Keypair.generate().publicKey;
    const init = await ix.initTrader(me, me);
    expect(await dropExistingInits(fake(false), [init])).toEqual([init]);
  });

  it("makes no RPC call when there is no init_trader", async () => {
    const other = SystemProgram.transfer({ fromPubkey: Keypair.generate().publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 });
    const conn = { getMultipleAccountsInfo: async () => { throw new Error("should not be called"); } };
    expect(await dropExistingInits(conn, [other])).toEqual([other]);
  });
});
