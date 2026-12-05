import { respond } from "@/lib/server/http";
import { mainnetFee } from "@/lib/server/mainnet";

export const dynamic = "force-dynamic";

/** Mainnet priority fee in microlamports per compute unit. lib/fees.ts limits it before devnet transactions use it. */
export const GET = () => respond(async () => ({ mainnet: await mainnetFee() }));
