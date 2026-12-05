/** Finds every push-oracle price account for a feed on MAINNET (read only) and prints how fresh each one is.
 *  pnpm tsx scripts/scan-feeds.ts BTC ETH HYPE        SAMPLES=12 to measure the fresh ones every 10 seconds */
import { PublicKey } from "@solana/web3.js";
import { MARKETS } from "../lib/perp";

const PUSH_ORACLE = new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ", DISCRIMINATOR = "22f123639d7ef4cd";
type Account = { owner: string; data: [string, string] } | null;

async function read(keys: string[]): Promise<Account[]> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [keys, { encoding: "base64", commitment: "confirmed" }] });
  const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => null);
  const j = await r?.json().catch(() => null);
  if (!j?.result) throw new Error(`Mainnet read failed (${r?.status ?? "network"})`);
  return j.result.value;
}
function check(a: Account, feedId: string) {
  if (!a) return null;
  const d = Buffer.from(a.data[0], "base64");
  return {
    age: Math.round(Date.now() / 1000 - Number(d.readBigInt64LE(93))), price: Number(d.readBigInt64LE(73)) * 10 ** d.readInt32LE(89),
    valid: a.owner === PYTH_RECEIVER && d.toString("hex", 0, 8) === DISCRIMINATOR && d[40] === 1 && d.toString("hex", 41, 73) === feedId,
  };
}

const symbols = process.argv.slice(2), fresh: { label: string; key: string; feedId: string; ages: number[] }[] = [];
const catalog: { id: string; attributes: { symbol: string } }[] = await (await fetch("https://hermes.pyth.network/v2/price_feeds?asset_type=crypto")).json();
for (const symbol of symbols) {
  const { feedId } = MARKETS.find((m) => m.symbol === symbol)!;
  console.log(`${symbol}: feed id matches Crypto.${symbol}/USD: ${catalog.find((f) => f.attributes.symbol === `Crypto.${symbol}/USD`)?.id === feedId}`);
  const keys = Array.from({ length: 1000 }, (_, s) => PublicKey.findProgramAddressSync([Buffer.from([s & 255, s >> 8]), Buffer.from(feedId, "hex")], PUSH_ORACLE)[0].toBase58());
  for (let i = 0; i < keys.length; i += 100) {
    (await read(keys.slice(i, i + 100))).forEach((a, j) => {
      const c = check(a, feedId);
      if (!c || (c.age > 3600 && i + j > 0)) return;
      console.log(`  shard ${i + j} ${keys[i + j]} age ${c.age}s valid ${c.valid} $${c.price}`);
      if (c.valid && c.age < 300) fresh.push({ label: `${symbol} shard ${i + j}`, key: keys[i + j], feedId, ages: [] });
    });
  }
}
for (let n = Number(process.env.SAMPLES ?? 0); n > 0 && fresh.length; n--) {
  (await read(fresh.map((f) => f.key))).forEach((a, i) => fresh[i].ages.push(check(a, fresh[i].feedId)!.age));
  if (n > 1) await new Promise((r) => setTimeout(r, 10_000));
}
for (const f of fresh) if (f.ages.length) console.log(`${f.label} ${f.key} ages: ${f.ages.join(" ")}`);
