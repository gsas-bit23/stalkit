/** Profile "Stalkit trades" feed: this program's own history decoded with the IDL (lib/server/portfolio.ts). */
import { describe, expect, it, vi } from "vitest";
import { BorshInstructionCoder } from "@coral-xyz/anchor";
import BN from "bn.js";
import { Connection, Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import { getProgram, MARKETS, PROGRAM_ID, traderPda } from "../lib/perp";
import type { RawTx } from "../lib/server/events";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({ db: async () => 0 }));
const { mergeActivity } = await import("../lib/server/portfolio");

const coder = new BorshInstructionCoder(getProgram(new Connection("http://localhost")).idl);
const wallet = Keypair.generate().publicKey, trader = traderPda(wallet).toBase58(), SOL = MARKETS[0];
const other = () => Keypair.generate().publicKey.toBase58();

/** A v1-style "json" tx: accountKeys + instructions + transactionConfig, as devnet and the ER return now. */
function tx(sig: string, time: number, ixs: { name: string; args: object; accounts: string[] }[], err: unknown = null): RawTx {
  const keys = [wallet.toBase58(), PROGRAM_ID.toBase58()];
  const at = (k: string) => { const i = keys.indexOf(k); if (i >= 0) return i; keys.push(k); return keys.length - 1; };
  const instructions = ixs.map((ix) => ({ programIdIndex: 1, accounts: ix.accounts.map(at), data: bs58.encode(coder.encode(ix.name, ix.args)) }));
  return { blockTime: time, transaction: { signatures: [sig], message: { accountKeys: keys, instructions, transactionConfig: {} } as never }, meta: { err, loadedAddresses: { writable: [], readonly: [] } } };
}
const open = (name: "openPosition" | "erOpenPosition") => ({
  name, args: { id: new BN(1), isLong: true, size: new BN(2e9), margin: new BN(1e6), limitPrice: new BN(0) },
  accounts: name === "openPosition" ? [wallet.toBase58(), SOL.address, trader, other()] : [wallet.toBase58(), wallet.toBase58(), other(), SOL.address, trader, other(), other()],
});

describe("Stalkit trades feed", () => {
  it("decodes L1 and Fast ER trades, newest first, ER flagged", () => {
    const l1 = [tx("A", 100, [open("openPosition")]), tx("B", 300, [{ name: "closePosition", args: {}, accounts: [wallet.toBase58(), SOL.address, trader, other()] }])];
    const er = [tx("C", 200, [open("erOpenPosition")])];
    const a = mergeActivity(wallet.toBase58(), l1, er);
    expect(a.map((x) => [x.sig, x.text, !!x.er])).toEqual([
      ["B", "Closed a SOL position", false],
      ["C", "Opened a long of 2 SOL", true],
      ["A", "Opened a long of 2 SOL", false],
    ]);
  });
  it("hides private-session instructions, failed txs and duplicates", () => {
    const priv = tx("P", 500, [{ name: "initPrivateSlot", args: { seed: [...Buffer.alloc(32, 7)] }, accounts: [wallet.toBase58(), other(), other()] }]);
    const failed = tx("F", 400, [open("openPosition")], { InstructionError: [0, "Custom"] });
    const dup = tx("D", 100, [open("openPosition")]);
    const a = mergeActivity(wallet.toBase58(), [priv, failed, dup, dup], []);
    expect(a.map((x) => x.sig)).toEqual(["D"]);
  });
  it("caps the list", () => {
    const many = Array.from({ length: 30 }, (_, i) => tx(`S${i}`, i, [open("openPosition")]));
    expect(mergeActivity(wallet.toBase58(), many, [], 15)).toHaveLength(15);
  });
});
