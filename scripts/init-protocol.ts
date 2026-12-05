/** Creates the protocol once, then lists every market in lib/markets.json that is not on chain yet.
 *  Timelocks default to 10 minutes; set TRANSFER_DELAY (seconds) to change. */
import { DEFAULT_MAX_AGE } from "../lib/oracle";
import { MARKETS, ORACLE, PROTOCOL } from "../lib/perp";
import { deployer, ix, listMarket, loadKey, program, send } from "./lib";

const delay = Number(process.env.TRANSFER_DELAY || 600);
if (await program.account.protocol.fetchNullable(PROTOCOL)) console.log("· protocol already exists");
else await send("init protocol", [ix.initProtocol(deployer.publicKey, delay, delay)], deployer);
if (await program.account.oracle.fetchNullable(ORACLE)) console.log("· oracle signer already set");
else await send("set oracle signer", [ix.setOracle(deployer.publicKey, loadKey("../solperp-notes/secrets/oracle-signer.json").publicKey, DEFAULT_MAX_AGE)], deployer);
for (const m of MARKETS) await listMarket(m);
