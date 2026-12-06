import { ApiError } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { latestUpdate } from "@/lib/server/pyth-relay";
import { limited } from "@/lib/server/rpc";
import { MARKETS } from "@/lib/perp";

export const dynamic = "force-dynamic";

/** Wormhole-signed Pyth updates (Hermes binary format) for ?feed=<hex>[,<hex>], for clients to post on devnet.
 *  Untrusted by design: the Pyth receiver verifies every guardian signature and the Merkle proof on chain. */
export const GET = (req: Request) =>
  respond(async () => {
    if (limited(req, 120, "pyth-update")) throw new ApiError(429, "Too many requests, slow down");
    const ids = (new URL(req.url).searchParams.get("feed") ?? "").split(",").map((s) => s.replace(/^0x/, "").toLowerCase()).filter(Boolean);
    if (!ids.length || ids.length > 4 || !ids.every((id) => MARKETS.some((m) => m.feedId === id))) throw new ApiError(400, "Unknown feed");
    return { updates: await Promise.all(ids.map(latestUpdate)) };
  });
