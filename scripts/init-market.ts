/** Creates the market once. Timelocks default to 10 minutes; set TRANSFER_DELAY (seconds) to change. */
import { MARKET } from "../lib/perp";
import { deployer, ix, program, send } from "./lib";

const delay = Number(process.env.TRANSFER_DELAY || 600);
if (await program.account.market.fetchNullable(MARKET)) console.log("market already exists");
else await send("init market", [ix.initMarket(deployer.publicKey, delay, delay)], deployer);
const m = await program.account.market.fetch(MARKET);
console.log({ market: MARKET.toBase58(), mint: m.mint.toBase58(), transferDelay: m.transferDelay.toNumber(), pool: m.pool.toNumber() / 1e6 });
