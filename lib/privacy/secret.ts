/** The per-wallet slot secret: derived from one wallet signature and kept in this browser only.
 *  Losing it is harmless (sign again: ed25519 signatures are deterministic). Leaking it only links
 *  slot addresses to the wallet; it cannot move funds. */
import { SLOT_SECRET_MESSAGE, slotSecretFromSignature } from "./program";

const KEY = "stalkit-slot-secret:";
const hex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));

export async function getSlotSecret(wallet: string, signMessage: (m: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> {
  const cached = typeof localStorage !== "undefined" ? localStorage.getItem(KEY + wallet) : null;
  if (cached && /^[0-9a-f]{64}$/.test(cached)) return unhex(cached);
  const secret = slotSecretFromSignature(await signMessage(new TextEncoder().encode(SLOT_SECRET_MESSAGE)));
  if (typeof localStorage !== "undefined") localStorage.setItem(KEY + wallet, hex(secret));
  return secret;
}
