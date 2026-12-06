/** MagicBlock Private Ephemeral Rollup (TEE) connection layer.
 *
 *  Reads and writes against the TEE need an auth token tied to a wallet: the TEE only shows an account
 *  (or a transaction's details) to wallets in that account's permission. The token is obtained by
 *  signing a challenge from the TEE itself, cached per wallet in memory/sessionStorage until it expires,
 *  and only ever sent to the TEE. Never to our server, never logged (use `redactTokens`). */
import { Connection, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export const TEE_RPC_URL = "https://devnet-tee.magicblock.app";
export const TEE_WS_URL = "wss://devnet-tee.magicblock.app";
export { TEE_VALIDATOR } from "./privacy/program";

/** How trades are executed. UI labels must stay in sync with `EXECUTION_LABEL`. */
export type ExecutionMode = "private" | "fast" | "standard";
export const EXECUTION_LABEL: Record<ExecutionMode, string> = {
  private: "MagicBlock · Private",
  fast: "MagicBlock · Fast",
  standard: "Solana · Standard",
};

export type SignMessage = (message: Uint8Array) => Promise<Uint8Array>;
type Token = { token: string; expiresAt: number };

const tokens = new Map<string, Token>();
const pending = new Map<string, Promise<Token>>();
const STORE = "stalkit-tee-token:";
const MARGIN_MS = 5 * 60_000;

const known = new Set<string>();
/** Replaces every token this process has seen with <TOKEN>. Use on anything that might be logged or shown. */
export const redactTokens = (s: string) => {
  let out = s.replace(/token=[\w.\-~%]+/g, "token=<TOKEN>");
  for (const t of known) out = out.split(t).join("<TOKEN>");
  return out;
};

function fromStorage(wallet: string): Token | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const t = JSON.parse(sessionStorage.getItem(STORE + wallet) ?? "null") as Token | null;
    return t && t.expiresAt - MARGIN_MS > Date.now() ? t : null;
  } catch {
    return null;
  }
}

/** Same protocol as the SDK's getAuthToken (challenge -> wallet signature -> token), without pulling the SDK into the page. */
async function login(wallet: PublicKey, sign: SignMessage): Promise<Token> {
  const c = await fetch(`${TEE_RPC_URL}/auth/challenge?pubkey=${wallet.toBase58()}`).then((r) => r.json());
  if (typeof c?.challenge !== "string" || !c.challenge) throw new Error(c?.error || "The private rollup did not send a login challenge");
  const signature = await sign(new TextEncoder().encode(c.challenge));
  const r = await fetch(`${TEE_RPC_URL}/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pubkey: wallet.toBase58(), challenge: c.challenge, signature: bs58.encode(signature) }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status !== 200 || typeof j.token !== "string") throw new Error(`Private rollup login failed${j?.error ? `: ${j.error}` : ""}`);
  return { token: j.token, expiresAt: j.expiresAt ?? Date.now() + 30 * 86_400_000 };
}

/** Cached token for `wallet`, logging in (one signature) only when there is none or it is about to expire. */
export async function getTeeToken(wallet: PublicKey, sign: SignMessage): Promise<string> {
  const k = wallet.toBase58();
  const cached = tokens.get(k) ?? fromStorage(k);
  if (cached && cached.expiresAt - MARGIN_MS > Date.now()) {
    tokens.set(k, cached);
    known.add(cached.token);
    return cached.token;
  }
  let p = pending.get(k);
  if (!p) {
    p = login(wallet, sign).finally(() => pending.delete(k));
    pending.set(k, p);
  }
  const t = await p;
  tokens.set(k, t);
  known.add(t.token);
  if (typeof sessionStorage !== "undefined") sessionStorage.setItem(STORE + k, JSON.stringify(t));
  return t.token;
}
/** A token we already have, without prompting. */
export function cachedTeeToken(wallet: PublicKey): string | null {
  const k = wallet.toBase58();
  const t = tokens.get(k) ?? fromStorage(k);
  if (t) known.add(t.token);
  return t && t.expiresAt - MARGIN_MS > Date.now() ? t.token : null;
}
export function forgetTeeToken(wallet: PublicKey) {
  tokens.delete(wallet.toBase58());
  if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(STORE + wallet.toBase58());
}

const conns = new Map<string, Connection>();
/** Token-scoped connection to the TEE. Without a token the TEE answers, but hides every private account. */
export function teeConnection(token: string | null): Connection {
  const key = token ?? "";
  let c = conns.get(key);
  if (!c) {
    const q = token ? `?token=${encodeURIComponent(token)}` : "";
    c = new Connection(`${TEE_RPC_URL}${q}`, { commitment: "confirmed", wsEndpoint: `${TEE_WS_URL}${q}` });
    conns.set(key, c);
  }
  return c;
}

let integrity: Promise<{ ok: boolean; detail: string }> | null = null;
/** Intel TDX attestation of the TEE RPC (MagicBlock SDK verifyTeeRpcIntegrity). Cached for the session.
 *  Loaded lazily so the page does not carry the attestation library until private mode is used. */
export function verifyTee(): Promise<{ ok: boolean; detail: string }> {
  integrity ??= (async () => {
    const t0 = Date.now();
    try {
      const sdk = await import("@magicblock-labs/ephemeral-rollups-sdk");
      await sdk.verifyTeeRpcIntegrity(TEE_RPC_URL);
      return { ok: true, detail: `TDX quote verified in ${Date.now() - t0} ms` };
    } catch (e) {
      integrity = null;
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  })();
  return integrity;
}

export const teeExplorerTx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(TEE_RPC_URL)}`;
