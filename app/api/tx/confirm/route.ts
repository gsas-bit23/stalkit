import { ApiError } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { devnetRpc, limited, serverWsUrl } from "@/lib/server/rpc";

export const dynamic = "force-dynamic";

const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,100}$/;
const MAX_WAIT_MS = 18_000;
const POLL_MS = 250;

type Status = { confirmationStatus?: string | null; err?: unknown } | null;
type ConfirmResult = { status: "confirmed" | "failed" | "pending"; err?: unknown };

async function checkOnce(sig: string): Promise<ConfirmResult | null> {
  const res = await devnetRpc<{ value: Status[] }>("getSignatureStatuses", [[sig]]).catch(() => null);
  const s = res?.value?.[0];
  if (!s) return null;
  if (s.err) return { status: "failed", err: s.err };
  if (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized") return { status: "confirmed" };
  return null;
}

/** Server-side confirmation using Helius devnet WS signatureSubscribe (when available) raced with fast polling.
 *  Keeps HELIUS_API_KEY strictly on the server while avoiding repeated browser<->Vercel RTTs. */
function waitViaWs(sig: string, deadline: number, signal: AbortSignal): Promise<ConfirmResult | null> {
  const url = serverWsUrl();
  if (!url || typeof WebSocket === "undefined") return new Promise(() => {});
  return new Promise((resolve) => {
    let done = false;
    let ws: WebSocket | null = null;
    const finish = (v: ConfirmResult | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      try { ws?.close(); } catch { /* ignore */ }
      resolve(v);
    };
    const onAbort = () => finish(null);
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => finish(null), Math.max(500, deadline - Date.now()));
    try {
      ws = new WebSocket(url);
      ws.onopen = () => {
        ws?.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "signatureSubscribe", params: [sig, { commitment: "confirmed" }] }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.method === "signatureNotification") {
            const err = msg.params?.result?.value?.err ?? null;
            finish(err ? { status: "failed", err } : { status: "confirmed" });
          }
        } catch { /* ignore malformed frame */ }
      };
      ws.onerror = () => finish(null);
      ws.onclose = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function waitViaPoll(sig: string, deadline: number, signal: AbortSignal): Promise<ConfirmResult> {
  while (!signal.aborted && Date.now() < deadline) {
    const r = await checkOnce(sig);
    if (r) return r;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return { status: "pending" };
}

export const GET = (req: Request) =>
  respond(async () => {
    if (limited(req)) throw new ApiError(429, "Too many requests, slow down");
    const sig = new URL(req.url).searchParams.get("sig") ?? "";
    if (!SIG.test(sig)) throw new ApiError(400, "Invalid transaction signature");

    const immediate = await checkOnce(sig);
    if (immediate) return immediate;

    const deadline = Date.now() + MAX_WAIT_MS;
    const ac = new AbortController();
    req.signal.addEventListener("abort", () => ac.abort(), { once: true });
    try {
      const wsPromise = waitViaWs(sig, deadline, ac.signal).then((r) => r ?? new Promise<ConfirmResult>(() => {}));
      const pollPromise = waitViaPoll(sig, deadline, ac.signal);
      return await Promise.race([wsPromise, pollPromise]);
    } finally {
      ac.abort();
    }
  });
