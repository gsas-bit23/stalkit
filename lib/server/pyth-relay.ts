import "server-only";
import { marketPriceFeeds, MARKETS } from "../perp";
import { ApiError } from "./auth";
import { hermesLatestUrl, parseHermesLatest } from "../pyth-post";
import { assembleVaa, decodeUpdates, encodeAccumulator, parsePriceMessage, readUpdateAccount, vaaChunks, type JsonTx, type MerkleUpdate } from "../pyth-relay";
import { PYTH_RECEIVER as RECEIVER_KEY } from "../price-feeds";
import { mainnetReadRpc } from "./rpc";

const PYTH_RECEIVER = RECEIVER_KEY.toBase58();

export type RelayedUpdate = { feedId: string; update: string; publishTime: number; price: number; source: "hermes" | "mainnet-push-tx"; sourceTx?: string };

type Sig = { signature: string; err: unknown; slot: number };
const getTx = (sig: string) => mainnetReadRpc<JsonTx | null>("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
const sigsOf = (addr: string, limit: number, before?: string) =>
  mainnetReadRpc<Sig[]>("getSignaturesForAddress", [addr, { limit, commitment: "confirmed", ...(before ? { before } : {}) }]);
const accountsOf = (addrs: string[]) =>
  mainnetReadRpc<{ value: ({ data: [string, string]; owner: string } | null)[] }>("getMultipleAccounts", [addrs, { encoding: "base64", commitment: "confirmed" }]);

/** The account's successful txs in `slot`. Mainnet price accounts are referenced mostly by programs that only read
 *  them, so the newest txs are rarely the update: it is found by the slot that wrote the account. Pages back at
 *  most 3 × 250 signatures (minutes of reader traffic; Pyth updates these accounts at least once a minute). */
async function sigsInSlot(addr: string, slot: number): Promise<Sig[]> {
  let before: string | undefined;
  for (let page = 0; page < 3; page++) {
    const sigs = await sigsOf(addr, 250, before);
    const hit = sigs.filter((s) => s.slot === slot && !s.err);
    if (hit.length || !sigs.length || sigs[sigs.length - 1].slot < slot) return hit;
    before = sigs[sigs.length - 1].signature;
  }
  return [];
}

/** The Hermes-format update for `u`, from its tx and the Wormhole writes that filled its encoded-VAA account. */
async function rebuild(tx: JsonTx, u: MerkleUpdate, sig: string): Promise<RelayedUpdate> {
  // Newest first, from the update tx back to (at most) the account's init. The pusher reuses encoded-VAA
  // accounts, so writes newer than the update belong to a later VAA and must not be used.
  const all = await sigsOf(u.encodedVaa, 25);
  const at = all.findIndex((x) => x.signature === sig);
  if (at < 0) throw new Error("Update tx is not among the encoded VAA's recent txs");
  const older = all.slice(at + 1, at + 6).filter((x) => !x.err);
  const txs = [tx, ...(await Promise.all(older.map((x) => getTx(x.signature).catch(() => null)))).filter((t): t is JsonTx => !!t)];
  const vaa = assembleVaa(vaaChunks(txs, u.encodedVaa));
  const p = parsePriceMessage(u.message);
  return { feedId: u.feedId, update: encodeAccumulator(vaa, [u]).toString("base64"), publishTime: u.publishTime, price: Number(p.price) * 10 ** p.expo, source: "mainnet-push-tx", sourceTx: sig };
}

/** Latest signed update for one feed, rebuilt from the mainnet push-oracle tx that last wrote one of the market's
 *  price accounts (freshest account first). */
async function fromMainnet(feedId: string): Promise<RelayedUpdate> {
  const m = MARKETS.find((x) => x.feedId === feedId);
  if (!m) throw new Error("Unknown feed");
  const addrs = marketPriceFeeds(m);
  const { value } = await accountsOf(addrs);
  const accounts = value
    .flatMap((a, i) => {
      if (!a || a.owner !== PYTH_RECEIVER) return [];
      const info = readUpdateAccount(Buffer.from(a.data[0], "base64"));
      return info && info.feedId === feedId ? [{ addr: addrs[i], ...info }] : [];
    })
    .sort((a, b) => b.publishTime - a.publishTime);
  for (const a of accounts) {
    for (const s of await sigsInSlot(a.addr, a.postedSlot).catch(() => [])) {
      const tx = await getTx(s.signature).catch(() => null);
      const u = tx && decodeUpdates(tx).find((x) => x.feedId === feedId);
      if (!tx || !u) continue;
      try {
        return await rebuild(tx, u, s.signature);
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
