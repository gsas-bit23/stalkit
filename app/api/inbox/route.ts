import { readSession } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { inbox, markRead } from "@/lib/server/social";

export const GET = (req: Request) => respond(async () => inbox(readSession(req)));
/** Marks your notifications as read. */
export const POST = (req: Request) => respond(async () => ({ read: (await markRead(readSession(req))).length }));
