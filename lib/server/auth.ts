import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { parseMessage, type Signed } from "../auth-message";
import { db } from "./db";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const MAX_AGE = 5 * 60_000;
const SESSION_MS = 12 * 3600_000;

export const isWallet = (s: unknown): s is string => {
  try { return typeof s === "string" && bs58.decode(s).length === 32; } catch { return false; }
};

/** Verifies {wallet, message, signature} and burns the nonce. */
export async function verifySigned(body: unknown, host: string): Promise<Signed & { wallet: string; message: string; signature: string }> {
  const { wallet, message, signature } = (body ?? {}) as Record<string, unknown>;
  if (!isWallet(wallet) || typeof message !== "string" || typeof signature !== "string") throw new ApiError(400, "Malformed request");
  const s = parseMessage(message);
  if (!s) throw new ApiError(400, "Malformed message");
  let ok = false;
  try { ok = nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(signature), bs58.decode(wallet)); } catch {}
  if (!ok) throw new ApiError(401, "Invalid signature");
  if (s.domain !== host) throw new ApiError(401, "Signed for a different site");
  if (Math.abs(Date.now() - s.time) > MAX_AGE) throw new ApiError(401, "Signature expired, please sign again");
  if (s.nonce.length < 16) throw new ApiError(400, "Malformed message");
  if (!(await db<boolean>("use_nonce", { nonce: s.nonce, wallet }))) throw new ApiError(401, "Signature already used");
  return { ...s, wallet, message, signature };
}

// Polling can't pop up the wallet every few seconds. Signing in returns a short-lived token that
// only unlocks reading *your own* notifications and messages. Every write still needs a signature.
// The key is its own secret, used only for these MACs: never derived from the database secret, and never a
// default when unset (that would make every token forgeable).
function macKey(use: "session" | "image") {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error("SESSION_SECRET is not set (32 bytes or more)");
  return createHash("sha256").update(`${use}:${secret}`).digest();
}
export const mac = (payload: string, use: "session" | "image" = "session") => createHmac("sha256", macKey(use)).update(payload).digest();

export function issueSession(wallet: string) {
  const payload = `${wallet}.${Date.now() + SESSION_MS}`;
  return `${payload}.${mac(payload).toString("hex")}`;
}
export function readSession(req: Request): string {
  const [wallet, exp, sig] = (req.headers.get("authorization") ?? "").replace("Bearer ", "").split(".");
  const given = Buffer.from(sig ?? "", "hex"), want = mac(`${wallet}.${exp}`);
  if (given.length !== want.length || !timingSafeEqual(given, want) || Number(exp) < Date.now()) throw new ApiError(401, "Please sign in");
  return wallet;
}
