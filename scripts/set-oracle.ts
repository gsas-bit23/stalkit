/** Changes the key that signs prices, or how old a price may be (5 to 120 seconds). Takes effect at once.
 *  pnpm tsx scripts/set-oracle.ts --max-age 60        pnpm tsx scripts/set-oracle.ts --signer <pubkey> */
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import { ORACLE } from "../lib/perp";
import { deployer, ix, program, send } from "./lib";

const { values: a } = parseArgs({ options: { signer: { type: "string" }, "max-age": { type: "string" } } });
const now = await program.account.oracle.fetch(ORACLE);
await send("update oracle", [ix.setOracle(deployer.publicKey, a.signer ? new PublicKey(a.signer) : now.signer, Number(a["max-age"] ?? now.maxPriceAge))], deployer);
