import "server-only";

/** The database operations the server may run, one named, secret-gated SQL function each
 *  (supabase/migrations/20261207000000_named_server_functions.sql). There is no way to send SQL text. */
export type DbFn =
  | "use_nonce" | "ensure_profile" | "profile" | "relation" | "record_view" | "update_profile"
  | "follow" | "unfollow" | "send_message" | "inbox" | "mark_read" | "thread" | "people" | "audience" | "notify_rows";

/** Calls `srv_<fn>(secret, args)` through PostgREST and returns its jsonb result. */
export async function db<T = unknown>(fn: DbFn, args: Record<string, unknown> = {}): Promise<T> {
  // SOLPERP_ prefix on purpose: never pick up another project's SUPABASE_* variables.
  const { SOLPERP_SUPABASE_URL: url, SOLPERP_SUPABASE_PUBLISHABLE_KEY: key, SOLPERP_SUPABASE_SERVER_SECRET: secret } = process.env;
  if (!url || !key || !secret) throw new Error("database is not configured");
  const r = await fetch(`${url}/rest/v1/rpc/srv_${fn}`, {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify({ p_secret: secret, p_args: args }),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000), // no retry: a write may already have gone through
  });
  if (!r.ok) throw new Error(`database error ${r.status}`); // never include the body: it may echo the request
  return r.json();
}
