/** Private-mode liquidation keeper. The keeper key is a member of every private account, so with its own
 *  TEE token it can see private positions that nobody else can, and liquidate the unhealthy ones inside
 *  the TEE using the signed oracle price.
 *
 *  pnpm tsx scripts/keeper.ts [--once]      (APP_URL = where signed prices come from; this branch's server
 *                                            signs for this branch's program, e.g. http://localhost:3077) */
import { pathToFileURL } from "node:url";
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { freshPrice, priceInstruction } from "../lib/oracle";
import { MARKETS, PROGRAM_ID, type Market } from "../lib/perp";
import { privacyInstructions } from "../lib/privacy/program";
import { loadKey, program } from "./lib";
import { APP, decodePosition, rpc, teeFor, teeSend } from "./private-lib";

const PRIVATE_SLOT_SPACE = 8 + 145 + 33;

export type PriceSource = (market: Market) => Promise<{ price: number; ix: TransactionInstruction }>;
export const livePrices: PriceSource = async (m) => {
  const p = await freshPrice(m.symbol, { base: APP, headroom: 20 });
  return { price: Number(p.price) * 10 ** p.expo, ix: priceInstruction(p) };
};

export type Found = { address: PublicKey; owner: PublicKey; market: Market; long: boolean; size: number; entry: number; margin: number; equity: number; maintenance: number };

/** Private positions the keeper can see on the TEE, with their health at the current price. */
export async function scan(keeper: Keypair, markets: Market[], prices: PriceSource, log: (...a: unknown[]) => void = console.log) {
  const { url } = await teeFor(keeper);
  const r = await rpc(url, "getProgramAccounts", [PROGRAM_ID.toBase58(), { encoding: "base64", commitment: "confirmed", filters: [{ dataSize: PRIVATE_SLOT_SPACE }] }]);
  const accounts: { pubkey: string; account: { data: [string, string] } }[] = Array.isArray(r.json?.result) ? r.json.result : [];
  log(`keeper ${keeper.publicKey.toBase58()} sees ${accounts.length} private slot(s) on the TEE`);
  const byAddr = new Map(markets.map((m) => [m.address, m]));
  const cache = new Map<string, Awaited<ReturnType<PriceSource>>>();
  const out: (Found & { ix: TransactionInstruction })[] = [];
  for (const a of accounts) {
    const p = decodePosition(a.account.data[0]);
    if (!p || p === "undecodable" || p.size === 0) continue;
    const m = byAddr.get(p.market);
    if (!m) continue;
    const px = cache.get(m.address) ?? (await prices(m));
    cache.set(m.address, px);
    const pnl = (px.price - p.entry) * p.size * (p.side === "LONG" ? 1 : -1);
    const equity = p.margin + pnl, maintenance = (px.price * p.size * m.maintenanceBps) / 10_000;
    out.push({ address: new PublicKey(a.pubkey), owner: new PublicKey(p.owner), market: m, long: p.side === "LONG", size: p.size, entry: p.entry, margin: p.margin, equity, maintenance, ix: px.ix });
  }
  return out;
}

/** Liquidates every unhealthy private position the keeper can see. Returns the signatures. */
export async function liquidateUnhealthy(keeper: Keypair, markets: Market[], prices: PriceSource = livePrices, log: (...a: unknown[]) => void = console.log) {
  const { conn } = await teeFor(keeper);
  const px = privacyInstructions(program);
  const sigs: string[] = [];
  for (const f of await scan(keeper, markets, prices, log)) {
    const healthy = f.equity >= f.maintenance;
    log(`  ${f.address.toBase58().slice(0, 8)}… ${f.market.symbol} ${f.long ? "LONG" : "SHORT"} ${f.size} equity ${f.equity.toFixed(2)} vs maintenance ${f.maintenance.toFixed(2)} -> ${healthy ? "healthy" : "LIQUIDATE"}`);
    if (healthy) continue;
    sigs.push(await teeSend(conn, `keeper er_liquidate ${f.market.symbol}`, [px.erLiquidate(keeper.publicKey, f.owner, { address: f.address.toBase58(), market: f.market.address })], [keeper], [f.ix], log));
  }
  return sigs;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const keeper = loadKey("../solperp-notes/secrets/privacy-keeper.json");
  const once = process.argv.includes("--once");
  do {
    await liquidateUnhealthy(keeper, MARKETS.filter((m) => !m.paused)).catch((e) => console.error(String(e)));
    if (!once) await new Promise((r) => setTimeout(r, 10_000));
  } while (!once);
}
