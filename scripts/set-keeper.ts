/** Sets the private-mode keeper (member of every private account, runs TEE liquidations).
 *  pnpm tsx scripts/set-keeper.ts [--keeper <pubkey>]   default: ../solperp-notes/secrets/privacy-keeper.json */
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import { privacyInstructions } from "../lib/privacy/program";
import { deployer, loadKey, program, send } from "./lib";

const { values: a } = parseArgs({ options: { keeper: { type: "string" } } });
const keeper = a.keeper ? new PublicKey(a.keeper) : loadKey("../solperp-notes/secrets/privacy-keeper.json").publicKey;
await send(`set keeper ${keeper.toBase58()}`, [privacyInstructions(program).setKeeper(deployer.publicKey, keeper)], deployer);
