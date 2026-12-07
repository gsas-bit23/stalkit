import "server-only";
import { PROGRAM_ID } from "../perp";

const PUBLIC = "https://api.devnet.solana.com";
/** The Helius key lives here and in no other app code. Never send this URL to the browser or a log. */
export const serverRpcUrl = () =>
  process.env.RPC_URL || (process.env.HELIUS_API_KEY ? `https://devnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}` : PUBLIC);

/** Server-only WebSocket endpoint for Helius devnet signature subscriptions. Never sent to the browser. */
export const serverWsUrl = () =>
  !process.env.RPC_URL && process.env.HELIUS_API_KEY ? `wss://devnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}` : null;

/** JSON in, JSON out, for server routes. Errors never carry the URL, which holds the key. */
async function call<T>(label: string, url: string, body?: object): Promise<T> {
  const r = await fetch(url, {
    method: body ? "POST" : "GET", headers: { "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8_000), cache: "no-store",
  }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!r?.ok || !j || j.error) throw new Error(`${label} failed (${j?.error?.code ?? r?.status ?? "network"})`);
  return j;
}
const rpc = <T>(url: string, method: string, params: unknown) => call<{ result: T }>(method, url, { jsonrpc: "2.0", id: 1, method, params }).then((j) => j.result);

/** Devnet: this app's own program. */
export const devnetRpc = <T>(method: string, params: unknown) => rpc<T>(serverRpcUrl(), method, params);

// Mainnet is read only. These are the only ways to reach it, and none of them can send a transaction.
type MainnetRead = "getMultipleAccounts" | "getPriorityFeeEstimate" | "getAssetBatch" | "searchAssets" | "getTransactionsForAddress" | "getSignaturesForAddress" | "getTransaction";
const key = () => `api-key=${process.env.HELIUS_API_KEY}`;
export const mainnetRpc = <T>(method: MainnetRead, params: unknown) => rpc<T>(`https://mainnet.helius-rpc.com/?${key()}`, method, params);
/** Same, but falls back to a public mainnet RPC when no Helius key is set (local dev, previews without env):
 *  MAINNET_PUBLIC_RPC_URL, else api.mainnet-beta.solana.com. */
export const mainnetReadRpc = <T>(method: MainnetRead, params: unknown) =>
  process.env.HELIUS_API_KEY ? mainnetRpc<T>(method, params) : rpc<T>(process.env.MAINNET_PUBLIC_RPC_URL || "https://api.mainnet-beta.solana.com", method, params);
export const walletApi = <T>(wallet: string, what: "balances" | "identity") => call<T>(what, `https://api.helius.xyz/v1/wallet/${wallet}/${what}?${key()}`);
export const parsedHistory = <T>(body: object) => call<{ data: T[] }>("history", `https://mainnet.helius-rpc.com/v1/parsed-events/transaction-history?${key()}`, body).then((j) => j.data);

const ALLOWED = new Set([
  "getAccountInfo", "getMultipleAccounts", "getProgramAccounts", "getLatestBlockhash", "getBlockHeight", "getSlot", "getHealth", "getBalance",
  "getTokenAccountBalance", "getMinimumBalanceForRentExemption", "getFeeForMessage", "simulateTransaction", "sendTransaction",
  "getSignatureStatuses", "getSignaturesForAddress", "getTransaction",
]);

const WINDOW = 60_000;
const hits = new Map<string, { n: number; until: number }>();
/** Per server instance, which is enough to stop one visitor from burning the RPC quota. */
export function limited(req: Request, limit = 400, kind = "rpc") {
  const id = `${kind}:${ip(req)}`, now = Date.now(), h = hits.get(id);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  if (!h || h.until < now) { hits.set(id, { n: 1, until: now + WINDOW }); return false; }
  return ++h.n > limit;
}

/** In case an upstream error message ever quotes the URL we called. */
const clean = (s: string) => (process.env.HELIUS_API_KEY ? s.replaceAll(process.env.HELIUS_API_KEY, "") : s);
// Vercel sets x-real-ip to the connecting address and overwrites any value the client sent. x-forwarded-for
// keeps client-supplied entries, so trusting it would let anyone pick a fresh limit per request.
const ip = (req: Request) => req.headers.get("x-real-ip") ?? "unknown";
const fail = (status: number, message: string, id: unknown = null) =>
  Response.json({ jsonrpc: "2.0", id, error: { code: -32600, message } }, { status });

export async function proxyRpc(req: Request): Promise<Response> {
  if (limited(req)) return fail(429, "Too many requests, slow down");
  const text = await req.text();
  if (text.length > 20_000) return fail(413, "Request too large");
  let body: { id?: unknown; method?: string; params?: unknown[] };
  try { body = JSON.parse(text); } catch { return fail(400, "Malformed JSON"); }
  const { id = null, method = "", params = [] } = body ?? {};
  if (!ALLOWED.has(method)) return fail(400, "Method not allowed", id);
  if (method === "getProgramAccounts" && params[0] !== PROGRAM_ID.toBase58()) return fail(400, "Only this app's program can be listed", id);
  try {
    const r = await fetch(serverRpcUrl(), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), signal: AbortSignal.timeout(20_000), cache: "no-store",
    });
    // Passed on as text: parsing would round 64-bit numbers.
    return new Response(clean(await r.text()), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return fail(502, "Devnet RPC is not responding", id);
  }
}

// ---- Privacy Rings indexer and prover. Requests to the prover are already encrypted to its enclave by the browser.

const RING_ROUTES = /^(attestation|get(EncryptedUtxosByTags|ShieldedTransactionsBy(Tags|Nullifiers|Signature)|MerkleProofs|NonInclusionProofs)|prove\/[\w/-]+)$/;

export async function proxyRing(req: Request, path: string): Promise<Response> {
  if (limited(req)) return fail(429, "Too many requests, slow down");
  if (!RING_ROUTES.test(path) || !process.env.HELIUS_API_KEY) return fail(400, "Not available");
  const body = req.method === "POST" ? await req.arrayBuffer() : undefined;
  if (body && body.byteLength > 500_000) return fail(413, "Request too large");
  const url = new URL(`https://devnet.helius-rpc.com/v1/spr/${path}`);
  for (const [k, v] of new URL(req.url).searchParams) if (k !== "api-key") url.searchParams.append(k, v);
  url.searchParams.set("api-key", process.env.HELIUS_API_KEY);
  const pick = (h: Headers, more: string[]) => Object.fromEntries([...h].filter(([k]) => k.startsWith("spr-tee") || more.includes(k)));
  try {
    const r = await fetch(url, { method: req.method, body, headers: pick(req.headers, ["content-type", "x-sync", "x-async"]), signal: AbortSignal.timeout(50_000), cache: "no-store", redirect: "error" });
    return new Response(r.headers.get("content-type")?.includes("json") ? clean(await r.text()) : await r.arrayBuffer(), { status: r.status, headers: { ...pick(r.headers, ["content-type", "retry-after"]), "cache-control": "no-store" } });
  } catch {
    return fail(502, "The privacy service is not responding");
  }
}
