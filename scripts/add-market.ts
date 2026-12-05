/** Lists any Pyth feed as a new market, on chain and in lib/markets.json. Redeploy the site to show it.
 *
 *  pnpm tsx scripts/add-market.ts --symbol ETH --feed-id 0x... --price-feed <pubkey> --leverage 10 --oi-cap 1_000_000
 *  Optional: --name "Ethereum"  --maintenance-bps 500  --fee-bps 10  --chart ETH-USD  --allow-stale */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import { MARKETS, MAX_PRICE_AGE, parsePyth, PROTOCOL, type MarketInfo } from "../lib/perp";
import { connection, listMarket, program } from "./lib";

const str = { type: "string" } as const;
const { values: a } = parseArgs({ options: { symbol: str, name: str, "feed-id": str, "price-feed": str, leverage: str, "oi-cap": str, "maintenance-bps": str, "fee-bps": str, chart: str, "allow-stale": { type: "boolean" } } });
const num = (s: string | undefined, fallback: number) => (s === undefined ? fallback : Number(s.replaceAll("_", "")));
const need = (k: "symbol" | "feed-id" | "price-feed") => a[k] ?? fail(`--${k} is required`);
function fail(m: string): never { console.error(m); process.exit(1); }

const symbol = need("symbol").toUpperCase(), feedId = need("feed-id").replace(/^0x/, "").toLowerCase(), priceFeed = new PublicKey(need("price-feed"));
if (!/^[A-Z0-9]{1,12}$/.test(symbol)) fail("Symbol must be 1-12 letters or digits");
if (MARKETS.some((m) => m.symbol === symbol)) fail(`${symbol} is already in lib/markets.json. To put it on chain run scripts/init-protocol.ts`);

// 1. Pyth's own catalogue must agree that this id is <symbol>/USD.
const list: { id: string; attributes: { symbol: string } }[] = await (await fetch(`https://hermes.pyth.network/v2/price_feeds?asset_type=crypto&query=${symbol}`)).json();
const official = list.find((f) => f.id === feedId)?.attributes.symbol;
if (official !== `Crypto.${symbol}/USD`) fail(`Pyth lists ${feedId} as ${official ?? "nothing"}, not Crypto.${symbol}/USD`);

// 2. The account must hold that feed, and be kept up to date on this cluster.
const account = await connection.getAccountInfo(priceFeed);
if (!account || account.data.subarray(41, 73).toString("hex") !== feedId) fail("The price account does not hold this feed");
const age = Math.round(Date.now() / 1000 - parsePyth(account.data).publishedAt);
console.log(`Pyth ${official}: $${parsePyth(account.data).price}, published ${age}s ago`);
if (age > MAX_PRICE_AGE && !a["allow-stale"]) fail(`Nobody could trade this: the program needs a price under ${MAX_PRICE_AGE}s old. Pass --allow-stale to list it anyway.`);

const { marketCount } = await program.account.protocol.fetch(PROTOCOL);
const info: MarketInfo = {
  index: marketCount, symbol, name: a.name ?? symbol, feedId, priceFeed: priceFeed.toBase58(), maxLeverage: num(a.leverage, 5),
  maintenanceBps: num(a["maintenance-bps"], 500), feeBps: num(a["fee-bps"], 10), oiCap: num(a["oi-cap"], 250_000), chart: a.chart ?? null,
};
await listMarket(info);
const file = new URL("../lib/markets.json", import.meta.url);
writeFileSync(file, `[\n${[...JSON.parse(readFileSync(file, "utf8")), info].map((m) => `  ${JSON.stringify(m)}`).join(",\n")}\n]\n`);
console.log("Added to lib/markets.json");
