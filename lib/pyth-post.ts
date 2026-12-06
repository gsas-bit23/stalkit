/** Standard (Solana L1) prices when Pyth's sponsored push account is stale.
 *
 *  Devnet only keeps a few shard-0 push accounts fresh (SOL, sometimes BTC), and the program needs a
 *  PriceUpdateV2 no older than 60 s. So before a priced Solana instruction the client gets the latest
 *  Wormhole-signed update (from /api/oracle/update: Hermes when PYTH_HERMES_API_KEY is set, since Hermes needs a
 *  key since 2026-08; otherwise rebuilt from a recent mainnet Pyth push tx, see lib/pyth-relay.ts), posts it
 *  through the Pyth receiver (full guardian verification), points the instruction at that freshly posted
 *  account, and closes the account in the same flow to get the rent back. The relay is untrusted: the receiver
 *  checks signatures and the Merkle proof, the program checks owner, feed id, full verification and age.
 *
 *  Pure parts are unit tested in tests/pyth-post.test.ts. */
import { PublicKey, type Connection, type Signer, type TransactionInstruction, type VersionedTransaction } from "@solana/web3.js";
import { pythFeedAccount } from "./price-feeds";

export const HERMES_URL = "https://hermes.pyth.network";
/** Compute for one Stalkit priced instruction (open/close/margin/liquidate/send/accept use well under this). */
export const CONSUMER_CU = 150_000;

export type HermesLatest = { updates: string[]; parsed: { id: string; publishTime: number; price: bigint; expo: number }[] };

export const hermesLatestUrl = (feedIds: string[], base = HERMES_URL) =>
  `${base}/v2/updates/price/latest?${feedIds.map((id) => `ids[]=${id.replace(/^0x/, "")}`).join("&")}&encoding=base64&parsed=true`;

/** Parses Hermes' /v2/updates/price/latest response. Throws if a requested feed is missing. */
export function parseHermesLatest(body: unknown, feedIds: string[]): HermesLatest {
  const b = body as { binary?: { encoding?: string; data?: unknown }; parsed?: { id: string; price: { price: string; expo: number; publish_time: number } }[] };
  const data = b?.binary?.data;
  if (b?.binary?.encoding !== "base64" || !Array.isArray(data) || !data.length || !data.every((d) => typeof d === "string" && d.length > 0)) {
    throw new Error("Hermes returned no price update");
  }
  const parsed = (b.parsed ?? []).map((p) => ({ id: p.id.replace(/^0x/, "").toLowerCase(), publishTime: p.price.publish_time, price: BigInt(p.price.price), expo: p.price.expo }));
  for (const id of feedIds) {
    if (!parsed.some((p) => p.id === id.replace(/^0x/, "").toLowerCase())) throw new Error(`Hermes has no update for feed ${id.slice(0, 8)}…`);
  }
  return { updates: data as string[], parsed };
}

/** Latest signed updates for these Pyth feed ids (mainnet Hermes; read-only). */
export async function fetchHermesLatest(feedIds: string[], o: { base?: string; fetch?: typeof fetch } = {}): Promise<HermesLatest> {
  const r = await (o.fetch ?? fetch)(hermesLatestUrl(feedIds, o.base), { cache: "no-store" });
  if (!r.ok) throw new Error(`Hermes error ${r.status}`);
  return parseHermesLatest(await r.json(), feedIds);
}

/** Signed updates for these feeds from this app's /api/oracle/update (Hermes with a key, else rebuilt from a
 *  recent mainnet Pyth push tx). The relay is untrusted: the receiver verifies signatures and proofs on chain. */
export async function fetchPythUpdates(feedIds: string[], o: { base?: string; fetch?: typeof fetch } = {}) {
  const ids = feedIds.map((id) => id.replace(/^0x/, "").toLowerCase());
  const r = await (o.fetch ?? fetch)(`${o.base ?? ""}/api/oracle/update?feed=${ids.join(",")}`, { cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { updates?: { feedId: string; update: string; publishTime: number; price: number; source: string; sourceTx?: string }[]; error?: string } | null;
  if (!r.ok || !j?.updates) throw new Error(j?.error ?? `Price update unavailable (${r.status})`);
  for (const id of ids) if (!j.updates.some((u) => u.feedId === id && typeof u.update === "string" && u.update.length > 0)) throw new Error("Price update missing a feed");
  return j.updates;
}

/** Points every instruction that uses a market's sponsored push account at the posted update instead.
 *  `replace` maps push-account base58 → posted account. Other keys are left untouched. */
export function swapFeedAccounts(ixs: TransactionInstruction[], replace: Map<string, PublicKey>): TransactionInstruction[] {
  return ixs.map((ix) => {
    if (!ix.keys.some((k) => replace.has(k.pubkey.toBase58()))) return ix;
    return { ...ix, keys: ix.keys.map((k) => ({ ...k, pubkey: replace.get(k.pubkey.toBase58()) ?? k.pubkey })) } as TransactionInstruction;
  });
}

/** For each feed id: push account (what the instruction carries) → posted account. */
export function feedReplacements(feedIds: string[], posted: (feedId: string) => PublicKey) {
  return new Map(feedIds.map((id) => [pythFeedAccount(id).toBase58(), posted(`0x${id.replace(/^0x/, "")}`)]));
}

export type PostedTx = { tx: VersionedTransaction; signers: Signer[] };

/** Builds the versioned txs: [post (encoded VAA + verify + PriceUpdateV2)…, consumer ixs, close accounts].
 *  All are paid by `payer`; ephemeral signers (VAA and update accounts) are returned per tx and must sign
 *  after the wallet. `ixs` must carry the push accounts from `priceFeedOf(..., "l1")`. */
export async function buildPostedPriceTxs(a: {
  connection: Connection; payer: PublicKey; feedIds: string[]; updates: string[];
  ixs: TransactionInstruction[]; microLamports: number;
}): Promise<PostedTx[]> {
  const { PythSolanaReceiver } = await import("@pythnetwork/pyth-solana-receiver");
  const wallet = {
    publicKey: a.payer,
    signTransaction: async <T>(t: T) => t,
    signAllTransactions: async <T>(t: T[]) => t,
    payer: undefined as never,
  };
  const receiver = new PythSolanaReceiver({ connection: a.connection, wallet: wallet as never });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(a.updates);
  await builder.addPriceConsumerInstructions(async (get) => {
    const swapped = swapFeedAccounts(a.ixs, feedReplacements(a.feedIds, get));
    return swapped.map((instruction) => ({ instruction, signers: [], computeUnits: CONSUMER_CU }));
  });
  return builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: a.microLamports, tightComputeBudget: true }) as unknown as Promise<PostedTx[]>;
}

/** Index of the tx that runs our program (the one to show the user). */
export const consumerTxIndex = (txs: { tx: VersionedTransaction }[], programId: PublicKey) => {
  const i = txs.findIndex(({ tx }) => {
    const keys = tx.message.staticAccountKeys;
    return tx.message.compiledInstructions.some((c) => keys[c.programIdIndex]?.equals(programId));
  });
  return i < 0 ? txs.length - 1 : i;
};
