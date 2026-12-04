import "server-only";

/** Runs one parameterised statement through the secret-gated RPC. Read params as `$1->>'name'`. */
export async function sql<T = Record<string, unknown>>(query: string, params: Record<string, unknown> = {}): Promise<T[]> {
  // SOLPERP_ prefix on purpose: never pick up another project's SUPABASE_* variables.
  const { SOLPERP_SUPABASE_URL: url, SOLPERP_SUPABASE_PUBLISHABLE_KEY: key, SOLPERP_SUPABASE_SERVER_SECRET: secret } = process.env;
  if (!url || !key || !secret) throw new Error("database is not configured");
  const r = await fetch(`${url}/rest/v1/rpc/srv_exec`, {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify({ p_secret: secret, p_sql: query, p_params: params }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000), // no retry: a write may already have gone through
  });
  if (!r.ok) throw new Error(`database error ${r.status}`); // never include the body: it may echo the request
  return r.json();
}
