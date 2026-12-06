import { readSession } from "@/lib/server/auth";
import { respond } from "@/lib/server/http";
import { audience } from "@/lib/server/privacy-audience";

export const GET = (req: Request) => respond(async () => audience(readSession(req)));
