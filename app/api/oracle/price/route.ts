import { ApiError } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { signedPrices } from "@/lib/server/oracle";

export const dynamic = "force-dynamic";

/** Signed mainnet Pyth prices. ?symbol=SOL or ?feed_id=... for one, nothing for all. Public: keepers use it too. */
export const GET = (req: Request) =>
  respond(async () => {
    const q = new URL(req.url).searchParams, symbol = q.get("symbol")?.toUpperCase(), feed = q.get("feed_id")?.replace(/^0x/, "").toLowerCase();
    const all = await signedPrices();
    if (!symbol && !feed) return all;
    const one = all.find((p) => (symbol ? p.symbol === symbol : p.feed_id === feed));
    if (!one) throw new ApiError(404, "There is no live price for this market");
    return one;
  });
