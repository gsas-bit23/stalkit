/** Sets the private-mode keeper (member of every private account, runs TEE liquidations). The first keeper is set
 *  at once; replacing it is a timelocked proposal (apply it later with scripts/admin-changes.ts --apply).
 *  pnpm tsx scripts/set-keeper.ts [--keeper <pubkey>]   default: ../solperp-notes/secrets/privacy-keeper.json */
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import { adminChange } from "../lib/perp";
import { PRIVACY_CONFIG, privacyInstructions } from "../lib/privacy/program";
import { proposeOnce } from "./admin-changes";
import { deployer, loadKey, program, send } from "./lib";

const { values: a } = parseArgs({ options: { keeper: { type: "string" } } });
const keeper = a.keeper ? new PublicKey(a.keeper) : loadKey("../solperp-notes/secrets/privacy-keeper.json").publicKey;
const current = await program.account.privacyConfig.fetchNullable(PRIVACY_CONFIG);
if (current?.keeper.equals(keeper)) console.log(`keeper is already ${keeper.toBase58()}`);
else if (!current || current.keeper.equals(PublicKey.default)) await send(`set keeper ${keeper.toBase58()}`, [privacyInstructions(program).setKeeper(deployer.publicKey, keeper)], deployer);
else console.log(await proposeOnce(adminChange.keeper(keeper)));
