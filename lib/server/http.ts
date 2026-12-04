import "server-only";
import { ApiError } from "./auth";

export const respond = async (fn: () => Promise<unknown>) => {
  try {
    return Response.json(await fn(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ApiError) return Response.json({ error: e.message }, { status: e.status });
    console.error("api error:", e instanceof Error ? e.message : "unknown");
    return Response.json({ error: "Something went wrong, please try again" }, { status: 500 });
  }
};
