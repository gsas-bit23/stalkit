import { respond } from "@/lib/server/http";
import { marketTokens } from "@/lib/server/mainnet";

export const dynamic = "force-dynamic";

/** Mainnet name and logo of every traded token, by symbol. */
export const GET = () => respond(marketTokens);
