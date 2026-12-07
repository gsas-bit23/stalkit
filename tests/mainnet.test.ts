/** Read-only mainnet data. The Helius replies are stubbed. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clampFee, MAX_FEE, MIN_FEE, priorityFee } from "../lib/fees";
import { describeMainnet, marketTokens, readMainnet, type ParsedTx } from "../lib/server/mainnet";
import { LIVE_MARKETS } from "../lib/perp";
import { GET as image } from "../app/api/image/route";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({ db: async () => 0 }));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));
beforeEach(() => { vi.stubEnv("HELIUS_API_KEY", "test-helius-key"); vi.stubEnv("SESSION_SECRET", "s".repeat(32)); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const ME = "9iHt26mtKktTerxcSzGbYXNjK2oXvNCUiixxQRsswkWJ", BOB = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";
const SOL = "So11111111111111111111111111111111111111112", JUNK = "JDumaBZh38rp3ppjGSvWdc8CxF9Bs7CRgRaMDap5pump";

describe("mainnet history", () => {
  const tokens = new Map([[SOL, { symbol: "SOL", price: 50 }], [JUNK, { symbol: "JUNK", price: 0 }]]);
  const tx = (p: Partial<NonNullable<ParsedTx["parsed"]>>): ParsedTx =>
    ({ signature: "s", parsed: { blockTime: 1, feePayer: ME, nativeTransfers: [], tokenTransfers: [], summary: null, instructions: [], ...p } });
  const text = (t: ParsedTx) => { const e = describeMainnet(t, ME, tokens); return e && [e.text, e.wallet].filter(Boolean).join(" "); };
  const sol = (fromUserAccount: string, toUserAccount: string, amount: number) => ({ nativeTransfers: [{ fromUserAccount, toUserAccount, amount }] });

  it("swaps, with a symbol or a mint address in the description", () => {
    expect(text(tx({ summary: { type: "swap", description: `${ME} swapped 1.5 SOL for 2000 ${JUNK} via Jupiter` } }))).toBe("Swapped 1.5 SOL for 2,000 JUNK");
    expect(text(tx({ summary: { type: "swap", description: "something new" } }))).toBe("Swapped tokens");
  });
  it("sends and receives", () => {
    expect(text(tx(sol(ME, BOB, 2e9)))).toBe(`Sent 2 SOL to ${BOB}`);
    expect(text(tx({ feePayer: BOB, ...sol(BOB, ME, 2e9) }))).toBe(`Received 2 SOL from ${BOB}`);
  });
  it("hides dust, worthless tokens and other people's transactions", () => {
    expect(text(tx({ feePayer: BOB, ...sol(BOB, ME, 1000) }))).toBeNull();
    expect(text(tx({ feePayer: BOB, tokenTransfers: [{ fromUserAccount: BOB, toUserAccount: ME, rawTokenAmount: 1e15, decimals: 6, mint: JUNK }] }))).toBeNull();
    expect(text(tx({ feePayer: BOB, ...sol(BOB, JUNK, 2e9) }))).toBeNull();
    expect(text({ signature: "s" })).toBeNull();
  });
  it("names the app when it is not a plain transfer", () =>
    expect(text(tx({ ...sol(ME, BOB, 2e9), instructions: [{ innerInstructionIndex: null, programId: BOB, programName: "jupiter_perpetuals" }] }))).toBe("Used jupiter perpetuals"));
});

describe("portfolio", () => {
  it("only talks to mainnet, survives a failing part, and never contains the key", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      urls.push(url);
      if (url.includes("/identity")) throw new Error(url);
      if (url.includes("/balances")) return Response.json({ totalUsdValue: 12, balances: [{ mint: SOL, symbol: "SOL", balance: 1, usdValue: 12, logoUri: "https://x.test/a.png" }, { mint: JUNK, symbol: "JUNK", balance: 1e9, usdValue: null }] });
      if (url.includes("transaction-history")) return Response.json({ data: [] });
      const nft = (name: string) => ({ id: name, grouping: [{ group_key: "collection" }], content: { metadata: { name }, links: { image: "https://x.test/n.png" } } });
      const { method } = JSON.parse(String(init.body));
      return Response.json({ result: method === "searchAssets" ? { items: [nft("Ape #1"), nft("Claim 500 WIF"), nft("Pass (free.vc)")] } : method === "getAssetBatch" ? [null] : { data: [{ blockTime: 7 }] } });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await readMainnet(ME);
    expect(m).toMatchObject({ label: null, since: 7, history: [], balances: { usd: 12, tokens: [{ symbol: "wSOL" }] }, nfts: [{ name: "Ape #1" }] });
    expect(m.balances!.tokens).toHaveLength(1);
    expect(JSON.stringify([m, vi.mocked(console.error).mock.calls])).not.toMatch(/test-helius-key|helius/);
    expect(urls.filter((u) => !/^https:\/\/(mainnet\.helius-rpc\.com|api\.helius\.xyz)\//.test(u))).toEqual([]);

    // Pictures: the signed address works, any other is refused.
    vi.stubGlobal("fetch", async () => new Response("png", { headers: { "content-type": "image/png" } }));
    const src = `http://x${m.balances!.tokens[0].logo}`;
    expect((await image(new Request(src))).status).toBe(200);
    expect((await image(new Request(src.replace("a.png", "b.png")))).status).toBe(403);
  });
});

describe("priority fee", () => {
  it("keeps the mainnet hint inside the devnet range", () =>
    expect([0, 12_000, 13_500_000, null, "x"].map(clampFee)).toEqual([MIN_FEE, 12_000, MAX_FEE, MIN_FEE, MIN_FEE]));
  it("never blocks a transaction", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    expect((await priorityFee()).data.readUInt32LE(1)).toBe(MIN_FEE);
  });
});

describe("market icons", () => {
  it("every live market has an icon, BTC and ETH included, even when Helius is down", async () => {
    vi.stubGlobal("fetch", async () => new Response("nope", { status: 500 }));
    const t = (await marketTokens()) as Record<string, { name: string; logo: string | null }>;
    // HYPE has no Solana token and no bundled logo: the table shows its letters instead.
    for (const m of LIVE_MARKETS) {
      if (m.symbol === "HYPE") expect(t.HYPE?.logo).toBeNull();
      else expect(t[m.symbol]?.logo, m.symbol).toMatch(/^\/tokens\/[a-z]+\.webp$/);
    }
    expect(t.BTC.name).toBe("Bitcoin");
  });
  it("BTC and ETH take their logo from logoMint, keeping their own name", async () => {
    const BTC_LOGO_MINT = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      const ids: string[] = JSON.parse(init.body).params.ids;
      expect(ids).toContain(BTC_LOGO_MINT);
      return Response.json({ result: ids.map((id) => ({ id, content: { metadata: { name: `Wrapped ${id.slice(0, 4)}` }, links: { image: `https://img.example/${id}.png` } } })) });
    });
    const t = (await marketTokens()) as Record<string, { name: string; logo: string | null }>;
    expect(t.BTC.name).toBe("Bitcoin");
    expect(decodeURIComponent(t.BTC.logo!)).toContain(BTC_LOGO_MINT);
  });
});
