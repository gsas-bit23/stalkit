import { readSession } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { people } from "@/lib/server/social";

export const GET = (req: Request) =>
  respond(async () => ({ people: await people(readSession(req), (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 64)) }));
