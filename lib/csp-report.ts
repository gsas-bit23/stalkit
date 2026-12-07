type Report = { directive: string; blocked: string; page: string };

/** Origin only: a blocked URL's path or query could carry a token or a wallet address. */
const origin = (u: unknown) => {
  if (typeof u !== "string" || !u) return "";
  try { return new URL(u).origin; } catch { return u.slice(0, 40); } // "inline", "eval", "data", …
};
const path = (u: unknown) => {
  try { return typeof u === "string" ? new URL(u).pathname : ""; } catch { return ""; }
};

/** Both formats: legacy `report-uri` ({"csp-report": {...}}) and Reporting API `report-to` ([{type, body}]). */
export function parseReports(body: unknown): Report[] {
  const list = Array.isArray(body) ? body.filter((r) => r?.type === "csp-violation").map((r) => r.body) : [(body as Record<string, unknown>)?.["csp-report"]];
  return list.filter((r): r is Record<string, unknown> => !!r && typeof r === "object").slice(0, 20).map((r) => ({
    directive: String(r["effective-directive"] ?? r.effectiveDirective ?? r["violated-directive"] ?? "").slice(0, 40),
    blocked: origin(r["blocked-uri"] ?? r.blockedURL),
    page: path(r["document-uri"] ?? r.documentURL),
  }));
}
