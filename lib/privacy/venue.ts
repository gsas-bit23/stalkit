/** Which rollup an account is delegated to, read from MagicBlock's public delegation record on Solana. */
import { PublicKey, type Connection } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID, ER_VALIDATOR } from "../er";
import { TEE_VALIDATOR } from "./program";

export type Venue = "private" | "fast";
export const delegationRecordPda = (account: PublicKey) =>
  PublicKey.findProgramAddressSync([new TextEncoder().encode("delegation"), account.toBytes()], DELEGATION_PROGRAM_ID)[0];

/** The validator key sits right after the 8-byte discriminator; scan a little further to be layout-tolerant. */
export function venueFromRecord(data: Uint8Array | null | undefined): Venue | null {
  if (!data || data.length < 40) return null;
  const has = (k: PublicKey) => {
    const b = k.toBytes();
    for (let o = 0; o + 32 <= Math.min(data.length, 104); o += 8) if (b.every((x, i) => data[o + i] === x)) return true;
    return false;
  };
  if (has(TEE_VALIDATOR)) return "private";
  if (has(ER_VALIDATOR)) return "fast";
  return "fast";
}

export async function delegationVenue(conn: Connection, account: PublicKey): Promise<Venue | null> {
  const r = await conn.getAccountInfo(delegationRecordPda(account), "confirmed").catch(() => null);
  return r ? venueFromRecord(r.data) : null;
}
