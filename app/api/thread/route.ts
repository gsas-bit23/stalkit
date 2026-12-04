import { ApiError, isWallet, readSession } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { thread } from "@/lib/server/social";

export const GET = (req: Request) => respond(async () => {
  const me = readSession(req), peer = new URL(req.url).searchParams.get("with");
  if (!isWallet(peer)) throw new ApiError(400, "Invalid wallet address");
  return { messages: await thread(me, peer) };
});
