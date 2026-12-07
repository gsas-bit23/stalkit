import { parseReports } from "@/lib/csp-report";
import { limited } from "@/lib/server/rpc";

/** CSP violation reports, logged in one line each so the policy can be enforced once they stop. */
export async function POST(req: Request) {
  if (limited(req, 60, "csp")) return new Response(null, { status: 429 });
  const text = await req.text();
  if (text.length > 64_000) return new Response(null, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return new Response(null, { status: 400 }); }
  for (const r of parseReports(body)) console.warn(`csp violation: ${r.directive} blocked ${r.blocked || "?"} on ${r.page || "?"}`);
  return new Response(null, { status: 204 });
}
