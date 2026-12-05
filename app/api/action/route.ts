import { ApiError, verifySigned } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { limited } from "@/lib/server/rpc";
import { runAction } from "@/lib/server/social";

/** Every signed operation: {wallet, message, signature}. */
export const POST = (req: Request) =>
  respond(async () => {
    const signed = await verifySigned(await req.json().catch(() => null), req.headers.get("host") ?? "");
    // Each new profile costs a few hundred Helius credits, and new wallets are free to make.
    if (signed.action === "view_profile" && limited(req, 20, "view")) throw new ApiError(429, "Too many profile views, try again in a minute");
    return runAction(signed);
  });
