import "server-only";
import { marketPriceFeeds, MARKETS } from "../perp";
import { ApiError } from "./auth";
import { hermesLatestUrl, parseHermesLatest } from "../pyth-post";
import { assembleVaa, decodeUpdates, encodeAccumulator, parsePriceMessage, vaaChunks, type JsonTx } from "../pyth-relay";
import { mainnetReadRpc } from "./rpc";

export type RelayedUpdate = { feedId: string; update: string; publishTime: number; price: number; source: "hermes" | "mainnet-push-tx"; sourceTx?: string };

const getTx = (sig: string) => mainnetReadRpc<JsonTx | null>("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
const sigsOf = (addr: string, limit: number) =>
  mainnetReadRpc<{ signature: string; err: unknown; blockTime: number | null }[]>("getSignaturesForAddress", [addr, { limit, commitment: "confirmed" }]);

/** Latest signed update for one feed, rebuilt from the newest mainnet push-oracle tx that updated it. */
async function fromMainnet(feedId: string): Promise<RelayedUpdate> {
  const m = MARKETS.find((x) => x.feedId === feedId);
  if (!m) throw new Error("Unknown feed");
  const lists = await Promise.all(marketPriceFeeds(m).map((a) => sigsOf(a, 20).catch(() => [])));
  const sigs = lists.flat().filter((s) => !s.err).sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0));
  for (let i = 0; i < Math.min(sigs.length, 20); i += 4) {
    const batch = await Promise.all(sigs.slice(i, i + 4).map((s) => getTx(s.signature).catch(() => null)));
    for (let j = 0; j < batch.length; j++) {
      const tx = batch[j];
      const u = tx && decodeUpdates(tx).find((x) => x.feedId === feedId);
      if (!u) continue;
      try {
        // Newest first, from the update tx back to (at most) the account's init.
        const all = await sigsOf(u.encodedVaa, 12);
        const at = all.findIndex((x) => x.signature === sigs[i + j].signature);
        const older = all.slice(at + 1, at + 6).filter((x) => !x.err);
        const txs = [tx, ...(await Promise.all(older.map((x) => getTx(x.signature).catch(() => null)))).filter((t): t is JsonTx => !!t)];
        const vaa = assembleVaa(vaaChunks(txs, u.encodedVaa));
        const p = parsePriceMessage(u.message);
        return { feedId, update: encodeAccumulator(vaa, [u]).toString("base64"), publishTime: u.publishTime, price: Number(p.price) * 10 ** p.expo, source: "mainnet-push-tx", sourceTx: sigs[i + j].signature };
      } catch {
        continue;
      }
    }
  }
  throw new ApiError(503, "No recent signed Pyth update for this market. Try again in a moment.");
}

async function fromHermes(feedId: string, apiKey: string): Promise<RelayedUpdate> {
  const r = await fetch(hermesLatestUrl([feedId]), { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(6_000), cache: "no-store" });
  if (!r.ok) throw new Error(`Hermes ${r.status}`);
  const h = parseHermesLatest(await r.json(), [feedId]);
  return { feedId, update: h.updates[0], publishTime: h.parsed[0].publishTime, price: Number(h.parsed[0].price) * 10 ** h.parsed[0].expo, source: "hermes" };
}

const cache = new Map<string, { at: number; v: Promise<RelayedUpdate> }>();
/** Hermes when PYTH_HERMES_API_KEY is set, otherwise the mainnet push tx. Cached 2 s per feed. */
export function latestUpdate(feedId: string): Promise<RelayedUpdate> {
  const id = feedId.replace(/^0x/, "").toLowerCase(), hit = cache.get(id);
  if (hit && Date.now() - hit.at < 2_000) return hit.v;
  const key = process.env.PYTH_HERMES_API_KEY;
  const v = (key ? fromHermes(id, key).catch(() => fromMainnet(id)) : fromMainnet(id));
  cache.set(id, { at: Date.now(), v });
  v.catch(() => cache.delete(id));
  return v;
}
