import { verifySigned } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { runAction } from "@/lib/server/social";

/** Every signed operation: {wallet, message, signature}. */
export const POST = (req: Request) =>
  respond(async () => runAction(await verifySigned(await req.json().catch(() => null), req.headers.get("host") ?? "")));
