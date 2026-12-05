import { readSession } from "@/lib/server/auth";
import { syncRecentErNotifications } from "@/lib/server/events";
import { respond } from "@/lib/server/http";
import { inbox, markRead } from "@/lib/server/social";

export const GET = (req: Request) => respond(async () => {
  const wallet = readSession(req);
  // Best-effort throttled sync of recent ER transactions so transfer/rescue notifications appear automatically.
  await syncRecentErNotifications().catch(() => 0);
  return inbox(wallet);
});
/** Marks your notifications as read. */
export const POST = (req: Request) => respond(async () => ({ read: (await markRead(readSession(req))).length }));
