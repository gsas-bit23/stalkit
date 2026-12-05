/** Client-side-only delegate keypair storage for Hyperliquid-style 1-click trading sessions.
 *  The secret key is generated in the browser and NEVER sent to the server or logged. */
import { Keypair } from "@solana/web3.js";

const keyFor = (owner: string) => `stalkit:agent:${owner}`;

export function loadAgentKey(owner: string): Keypair | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(keyFor(owner));
    if (!raw) return null;
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length !== 64) return null;
    return Keypair.fromSecretKey(Uint8Array.from(arr));
  } catch {
    return null;
  }
}

export function createAgentKey(owner: string): Keypair {
  const kp = Keypair.generate();
  if (typeof window !== "undefined") {
    localStorage.setItem(keyFor(owner), JSON.stringify([...kp.secretKey]));
  }
  return kp;
}

export function clearAgentKey(owner: string): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(keyFor(owner));
  }
}
