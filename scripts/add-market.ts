/** Lists any Pyth feed as a new market, on chain and in lib/markets.json. Redeploy the site to show it.
 *
 *  pnpm tsx scripts/add-market.ts --symbol JTO --leverage 5 --oi-cap 250_000
 *  Optional: --name "Jito"  --maintenance-bps 500  --fee-bps 10  --chart JTO-USD  --mint <mainnet token, for the logo> */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Connection, PublicKey } from "@solana/web3.js";
import { MARKETS, PROTOCOL, type MarketInfo } from "../lib/perp";
import { listMarket, program } from "./lib";

const str = { type: "string" } as const;
const { values: a } = parseArgs({ options: { symbol: str, name: str, leverage: str, "oi-cap": str, "maintenance-bps": str, "fee-bps": str, chart: str, mint: str } });
const num = (s: string | undefined, fallback: number) => (s === undefined ? fallback : Number(s.replaceAll("_", "")));
function fail(m: string): never { console.error(m); process.exit(1); }

const symbol = (a.symbol ?? fail("--symbol is required")).toUpperCase();
if (!/^[A-Z0-9]{1,12}$/.test(symbol)) fail("Symbol must be 1-12 letters or digits");
if (MARKETS.some((m) => m.symbol === symbol)) fail(`${symbol} is already in lib/markets.json. To put it on chain run scripts/init-protocol.ts`);

// 1. The feed id comes from Pyth's own catalogue.
const list: { id: string; attributes: { symbol: string } }[] = await (await fetch(`https://hermes.pyth.network/v2/price_feeds?asset_type=crypto&query=${symbol}`)).json();
const feedId = list.find((f) => f.attributes.symbol === `Crypto.${symbol}/USD`)?.id ?? fail(`Pyth has no Crypto.${symbol}/USD feed`);

// 2. Pyth's sponsored account (shard 0 of its push oracle) must be kept up to date on MAINNET. Read only.
const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const priceFeed = PublicKey.findProgramAddressSync([Buffer.from([0, 0]), Buffer.from(feedId, "hex")], PUSH_ORACLE)[0];
const mainnet = new Connection(`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`, "confirmed");
const account = await mainnet.getAccountInfo(priceFeed);
if (!account || account.data.toString("hex", 41, 73) !== feedId) fail("Pyth has no sponsored mainnet account for this feed");
const age = Math.round(Date.now() / 1000 - Number(account.data.readBigInt64LE(93)));
console.log(`Pyth ${symbol}/USD: $${Number(account.data.readBigInt64LE(73)) * 10 ** account.data.readInt32LE(89)}, published ${age}s ago on mainnet`);
if (age > 90) fail("Pyth is not updating this feed on mainnet, so nobody could trade it.");

const { marketCount } = await program.account.protocol.fetch(PROTOCOL);
const info: MarketInfo = {
  index: marketCount, symbol, name: a.name ?? symbol, feedId, priceFeed: priceFeed.toBase58(), maxLeverage: num(a.leverage, 5),
  maintenanceBps: num(a["maintenance-bps"], 500), feeBps: num(a["fee-bps"], 10), oiCap: num(a["oi-cap"], 250_000), chart: a.chart ?? null, mint: a.mint,
};
await listMarket(info);
const file = new URL("../lib/markets.json", import.meta.url);
writeFileSync(file, `[\n${[...JSON.parse(readFileSync(file, "utf8")), info].map((m) => `  ${JSON.stringify(m)}`).join(",\n")}\n]\n`);
console.log("Added to lib/markets.json");
