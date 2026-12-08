import "server-only";
import { unstable_cache } from "next/cache";
import { LIVE_MARKETS } from "../perp";
import { mac } from "./auth";
import { mainnetRpc, parsedHistory, walletApi } from "./rpc";

// What a wallet really owns and does, read from Solana MAINNET through Helius. Nothing here can send a transaction.

const MINUTE = 60, DAY = 86_400, WSOL = "So11111111111111111111111111111111111111112";

/** Shared by all server instances. The time slot in the key means nobody is ever shown data older than `seconds`;
 *  `revalidate` alone would first serve the old copy. Only results are stored, never URLs. Errors are not stored. */
const cached = <T,>(name: string, seconds: number, read: (key: string) => Promise<T>) => (key = "") =>
  unstable_cache(() => read(key), ["mainnet", name, key, `${Math.floor(Date.now() / 1000 / seconds)}`], { revalidate: seconds })();

const imageUrl = (src?: string) => (src && /^https?:\/\//.test(src) ? `/api/image?u=${encodeURIComponent(src)}&s=${mac(src, "image").toString("hex")}` : null);

// ------------------------------------------------------------- tokens and fees

type Asset = {
  id: string; grouping?: { group_key: string }[];
  content?: { metadata?: { name?: string; symbol?: string }; links?: { image?: string } };
  token_info?: { symbol?: string; price_info?: { price_per_token?: number } };
};
const assets = (ids: string[]) => mainnetRpc<(Asset | null)[]>("getAssetBatch", { ids }).then((a) => a.filter((x) => !!x));

/** Bundled icons (public/tokens) so every market has one even when Helius is unavailable (local, no key). */
const LOCAL_LOGOS = new Set(["SOL", "BTC", "ETH", "HYPE", "JITOSOL", "JUP", "PYTH", "RAY", "JTO", "MSOL", "INF", "JLP", "ORE"]);
export const localLogo = (symbol: string) => (LOCAL_LOGOS.has(symbol) ? `/tokens/${symbol.toLowerCase()}.webp` : null);

/** Name from the market's own mint; logo from `logoMint` (BTC/ETH have no native Solana mint) or the mint, else bundled. */
// Bump the name when bundled logos change: the shared cache outlives deploys.
export const marketTokens = cached("tokens-2", DAY, async () => {
  const mints = LIVE_MARKETS.flatMap((m) => [m.mint, m.logoMint].filter((x): x is string => !!x));
  const byMint = new Map((await assets(mints).catch(() => [] as Asset[])).map((a) => [a.id, a]));
  return Object.fromEntries(LIVE_MARKETS.map((m) => {
    const c = m.mint ? byMint.get(m.mint)?.content : undefined;
    const l = byMint.get(m.logoMint ?? m.mint ?? "")?.content;
    return [m.symbol, { name: c?.metadata?.name ?? m.name, logo: imageUrl(l?.links?.image) ?? localLogo(m.symbol) }];
  }));
});

/** This app's accounts do not exist on mainnet, so the estimate is for a comparable program: Jupiter Perpetuals. */
export const mainnetFee = cached("fee", 20, () =>
  mainnetRpc<{ priorityFeeEstimate: number }>("getPriorityFeeEstimate", [{ accountKeys: ["PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBQQJmJu2"], options: { priorityLevel: "Medium" } }]).then((r) => r.priorityFeeEstimate));

// ------------------------------------------------------------- wallets

/** Native SOL's id in the Wallet API. It comes without a picture. */
const NATIVE = "So11111111111111111111111111111111111111111";
const SOL_LOGO = `https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/${WSOL}/logo.png`;
type Balance = { mint: string; symbol?: string; name?: string; balance: number; usdValue: number | null; logoUri?: string };

/** Tokens without a known price are left out: nearly all of them are spam. */
const balances = cached("balances", 5 * MINUTE, async (wallet) => {
  const r = await walletApi<{ balances: Balance[]; totalUsdValue: number }>(wallet, "balances");
  const tokens = r.balances.filter((b) => (b.usdValue ?? 0) >= 0.01).slice(0, 12)
    .map((b) => ({ mint: b.mint, symbol: b.mint === WSOL ? "wSOL" : (b.symbol || b.name || "").trim().slice(0, 12), amount: b.balance, usd: b.usdValue!, logo: imageUrl(b.mint === NATIVE ? SOL_LOGO : b.logoUri) }));
  return { usd: r.totalUsdValue, tokens };
});

/** Scam NFTs are mostly compressed (nearly free to mint, so not asked for here) or have a call to action for a name. */
const BAIT = /claim|airdrop|reward|gift|bonus|voucher|notification|visit|\$|\w\.[a-z]{2,6}\b/i;
const nfts = cached("nfts", 10 * MINUTE, async (wallet) => {
  const { items } = await mainnetRpc<{ items: Asset[] }>("searchAssets", { ownerAddress: wallet, tokenType: "regularNft", limit: 50, page: 1 });
  return items.flatMap((a) => {
    const name = a.content?.metadata?.name?.trim(), image = imageUrl(a.content?.links?.image);
    return name && image && !BAIT.test(name) && a.grouping?.some((g) => g.group_key === "collection") ? { id: a.id, name: name.slice(0, 40), image } : [];
  }).slice(0, 8);
});

const label = cached("identity", DAY, async (wallet) => {
  const i = await walletApi<{ name?: string; category?: string }>(wallet, "identity");
  return i.name ? { name: i.name, category: i.category ?? null } : null;
});

/** Unix time of the wallet's first mainnet transaction. */
const since = cached("since", DAY, async (wallet) => {
  const { data } = await mainnetRpc<{ data: { blockTime: number | null }[] }>("getTransactionsForAddress", [wallet, { transactionDetails: "signatures", sortOrder: "asc", limit: 1 }]);
  return data[0]?.blockTime ?? null;
});

type Transfer = { fromUserAccount: string | null; toUserAccount: string | null };
export type ParsedTx = {
  signature: string;
  parsed?: {
    blockTime: number | null; feePayer: string | null;
    nativeTransfers: (Transfer & { amount: number })[]; tokenTransfers: (Transfer & { rawTokenAmount: number; decimals: number; mint: string })[];
    summary: { type: string; description: string } | null;
    instructions: { innerInstructionIndex: number | null; programId: string; programName: string | null }[];
  };
};
type Token = { symbol: string; price: number };
export type MainnetEvent = { sig: string; time: number; text: string; wallet?: string };

const PLUMBING = new Set(["compute_budget", "system", "token", "token_2022", "associated_token_account", "memo", "lighthouse"]);
const MIN_RECEIVED_USD = 0.1;
/** "<wallet> swapped 1.5 SOL for 64.2 <mint> via Jupiter". Tokens appear as a symbol or a mint address. */
const SWAP = /swapped ([\d.]+) (\S+) for ([\d.]+) (\S+)/;

/** One line about a transaction from the wallet's point of view, or null if it is spam or not about this wallet. */
export function describeMainnet({ signature, parsed: t }: ParsedTx, wallet: string, tokens: Map<string, Token>): MainnetEvent | null {
  if (!t) return null;
  const item = (text: string, other?: string | null): MainnetEvent => ({ sig: signature, time: t.blockTime ?? 0, text, wallet: other ?? undefined });
  const units = (n: number, token: string) =>
    `${n.toLocaleString("en-US", { maximumSignificantDigits: n < 1 ? 3 : 6 })} ${tokens.get(token)?.symbol ?? (token.length > 30 ? `${token.slice(0, 4)}…` : token)}`;
  const own = t.feePayer === wallet || !!t.summary?.description.startsWith(wallet);
  if (own && t.summary?.type === "swap") {
    const s = t.summary.description.match(SWAP);
    return item(s ? `Swapped ${units(+s[1], s[2])} for ${units(+s[3], s[4])}` : "Swapped tokens");
  }
  const app = t.instructions.find((i) => i.innerInstructionIndex === null && !PLUMBING.has(i.programName ?? ""));
  if (own && app) return item(`Used ${app.programName?.replaceAll("_", " ") ?? `program ${app.programId.slice(0, 4)}…`}`);

  const moves = [...t.tokenTransfers.map((x) => ({ ...x, n: x.rawTokenAmount / 10 ** x.decimals })), ...t.nativeTransfers.map((x) => ({ ...x, n: x.amount / 1e9, mint: WSOL }))];
  const m = moves.find((x) => (x.fromUserAccount === wallet) !== (x.toUserAccount === wallet));
  if (!m) return null;
  if (m.fromUserAccount === wallet) return own ? item(`Sent ${units(m.n, m.mint)} to`, m.toUserAccount) : null;
  // Anyone can send dust or worthless tokens to a wallet to get into its history.
  if (m.n * (tokens.get(m.mint)?.price ?? 0) < MIN_RECEIVED_USD) return null;
  return item(`Received ${units(m.n, m.mint)} from`, m.fromUserAccount);
}

const history = cached("history", 2 * MINUTE, async (wallet) => {
  const txs = await parsedHistory<ParsedTx>({ address: wallet, limit: 40, tokenAccounts: "balanceChanged" });
  const mints = txs.flatMap(({ parsed: p }) => {
    const swap = p?.summary?.description.match(SWAP);
    return [...(swap ? [swap[2], swap[4]] : []), ...(p?.tokenTransfers ?? []).flatMap((x) => (x.fromUserAccount === wallet || x.toUserAccount === wallet ? x.mint : []))];
  }).filter((m) => m.length > 30);
  const tokens = new Map((await assets([...new Set([WSOL, ...mints])])).map((a) => [a.id, {
    symbol: (a.token_info?.symbol || a.content?.metadata?.symbol || a.id.slice(0, 4)).trim().slice(0, 12), price: a.token_info?.price_info?.price_per_token ?? 0,
  }]));
  return txs.flatMap((t) => describeMainnet(t, wallet, tokens) ?? []).slice(0, 15);
});

/** Parts that fail are null. The caller checks the profile's privacy setting first. */
export async function readMainnet(wallet: string) {
  const part = <T,>(read: (key: string) => Promise<T>) => read(wallet).catch((e) => { console.error("mainnet:", e instanceof Error ? e.message : "unknown"); return null; });
  const [b, n, l, s, h] = await Promise.all([part(balances), part(nfts), part(label), part(since), part(history)]);
  return { balances: b, nfts: n, label: l, since: s, history: h };
}
export type Mainnet = Awaited<ReturnType<typeof readMainnet>>;
