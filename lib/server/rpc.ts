import "server-only";
import { PROGRAM_ID } from "../perp";

const PUBLIC = "https://api.devnet.solana.com";
/** The Helius key lives here and in no other app code. Never send this URL to the browser or a log. */
export const serverRpcUrl = () =>
  process.env.RPC_URL || (process.env.HELIUS_API_KEY ? `https://devnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}` : PUBLIC);

const ALLOWED = new Set([
  "getAccountInfo", "getMultipleAccounts", "getProgramAccounts", "getLatestBlockhash", "getBlockHeight", "getSlot", "getHealth", "getBalance",
  "getTokenAccountBalance", "getMinimumBalanceForRentExemption", "getFeeForMessage", "simulateTransaction", "sendTransaction",
  "getSignatureStatuses", "getSignaturesForAddress", "getRecentPrioritizationFees", "getPriorityFeeEstimate",
]);

const LIMIT = 400, WINDOW = 60_000;
const hits = new Map<string, { n: number; until: number }>();
/** Per server instance, which is enough to stop one visitor from burning the RPC quota. */
function limited(ip: string) {
  const now = Date.now(), h = hits.get(ip);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  if (!h || h.until < now) { hits.set(ip, { n: 1, until: now + WINDOW }); return false; }
  return ++h.n > LIMIT;
}

const fail = (status: number, message: string, id: unknown = null) =>
  Response.json({ jsonrpc: "2.0", id, error: { code: -32600, message } }, { status });

export async function proxyRpc(req: Request): Promise<Response> {
  if (limited(req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown")) return fail(429, "Too many requests, slow down");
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
    const out = await r.json();
    // Pass on only JSON-RPC fields, so nothing else from upstream can leak.
    return Response.json({ jsonrpc: "2.0", id, ...(out.error ? { error: { code: out.error.code, message: String(out.error.message).replace(/https?:\S+/g, ""), data: out.error.data } } : { result: out.result }) }, { status: r.ok ? 200 : r.status, headers: { "cache-control": "no-store" } });
  } catch {
    return fail(502, "Devnet RPC is not responding", id);
  }
}
