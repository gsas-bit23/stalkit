/** Calls the real route handlers. Only the network is replaced: the Supabase migrations run in an in-process
 *  Postgres and every db() call goes to the same named srv_* function production calls; on-chain reads are stubbed. */
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { Connection, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { buildMessage, type Action, type Signed } from "../lib/auth-message";

const h = vi.hoisted(() => ({ db: null as unknown as PGlite, secret: "test-server-secret" }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({
  // The real named functions from the migration, called the way PostgREST calls them.
  db: async (fn: string, args: object = {}) =>
    ((await h.db.query(`select srv_${fn}($1, $2::jsonb) as r`, [h.secret, JSON.stringify(args)])).rows[0] as { r: unknown }).r,
}));
vi.mock("../lib/server/portfolio", () => ({
  readPortfolio: async () => ({ positions: [{ size: 1 }], collateral: 5 }), readActivity: async () => { throw new Error("rpc down"); },
}));
const readMainnet = vi.hoisted(() => vi.fn(async () => ({ balances: { usd: 3, tokens: [] } })));
vi.mock("../lib/server/mainnet", () => ({ readMainnet }));
const traders = vi.hoisted(() => ({}) as Record<string, object>);
vi.mock("../lib/perp", async (original) => {
  const m = await original<typeof import("../lib/perp")>();
  return { ...m, getProgram: (c: never) => { const p = m.getProgram(c); p.account.trader.fetch = (async (a: PublicKey) => { if (!traders[`${a}`]) throw new Error("no account"); return traders[`${a}`]; }) as never; return p; } };
});
const jobs = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("next/server", () => ({ after: (f: () => Promise<unknown>) => { jobs.push(f()); }, NextResponse: Response }));

const action = (await import("../app/api/action/route")).POST;
const inboxRoute = await import("../app/api/inbox/route");
const threadRoute = await import("../app/api/thread/route");
const peopleRoute = await import("../app/api/people/route");
const webhook = (await import("../app/api/helius-webhook/route")).POST;
const erNotify = (await import("../app/api/er/notify/route")).POST;
const { mac } = await import("../lib/server/auth");
const { describe: describeEvent, decode } = await import("../lib/server/events");
const perp = await import("../lib/perp");
const HOST = "app.test";
const MIGRATIONS = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();

const wallet = () => { const k = nacl.sign.keyPair(); return { ...k, address: bs58.encode(k.publicKey) }; };
type W = ReturnType<typeof wallet>;
function sign(w: W, a: Action, target = "", data: object = {}, o: Partial<Signed> = {}) {
  const message = buildMessage({ action: a, target, data: JSON.stringify(data), domain: HOST, time: Date.now(), nonce: crypto.randomUUID(), ...o });
  return { wallet: w.address, message, signature: bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), w.secretKey)) };
}
async function post(body: object) {
  const r = await action(new Request("http://x/api/action", { method: "POST", headers: { host: HOST }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
}
const session = async (w: W) => ({ headers: { authorization: `Bearer ${(await post(sign(w, "sign_in"))).session}` } });
const inbox = async (w: W) => (await inboxRoute.GET(new Request("http://x/api/inbox", await session(w)))).json();

let a: W, b: W;
beforeEach(async () => {
  vi.stubEnv("SESSION_SECRET", "x".repeat(32));
  h.db = new PGlite();
  for (const f of MIGRATIONS) await h.db.exec(readFileSync(`supabase/migrations/${f}`, "utf8"));
  await h.db.query("insert into private.server_secret(hash) values (sha256(convert_to($1, 'UTF8')))", ["test-server-secret"]);
  [a, b] = [wallet(), wallet()];
});

describe("database access (audit #6)", () => {
  it("every server function refuses a wrong or missing secret", async () => {
    const fns = (await h.db.query<{ proname: string }>("select proname from pg_proc where proname like 'srv\_%' order by 1")).rows.map((r) => r.proname);
    expect(fns.length).toBeGreaterThan(10);
    for (const fn of fns) {
      for (const secret of ["wrong", null]) {
        await expect(h.db.query(`select ${fn}($1, '{}'::jsonb)`, [secret])).rejects.toThrow("forbidden");
      }
    }
  });
  it("there is no function that runs SQL text, and no table is readable without one", async () => {
    const args = (await h.db.query<{ a: string }>("select pg_get_function_identity_arguments(oid) as a from pg_proc where proname like 'srv\_%'")).rows.map((r) => r.a);
    expect(new Set(args)).toEqual(new Set(["p_secret text, p_args jsonb"]));
    expect((await h.db.query("select 1 from pg_proc where proname = 'srv_exec'")).rows).toHaveLength(0);
    const open = await h.db.query("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity");
    expect(open.rows).toEqual([]);
  });
  it("a signature nonce is used once, even across wallets", async () => {
    const s = sign(a, "sign_in");
    expect((await post(s)).status).toBe(200);
    expect((await post(s)).status).toBe(401);
  });
});

describe("signatures", () => {
  it("accepts a valid one", async () => expect((await post(sign(a, "sign_in"))).status).toBe(200));
  it("rejects another wallet's signature", async () => expect((await post({ ...sign(a, "sign_in"), wallet: b.address })).status).toBe(401));
  it("rejects a tampered message", async () => {
    const s = sign(a, "follow", b.address);
    expect((await post({ ...s, message: s.message.replace("follow", "unfollow") })).status).toBe(401);
  });
  it("rejects stale and future timestamps", async () => {
    expect((await post(sign(a, "sign_in", "", {}, { time: Date.now() - 301_000 }))).status).toBe(401);
    expect((await post(sign(a, "sign_in", "", {}, { time: Date.now() + 400_000 }))).status).toBe(401);
  });
  it("rejects a replay", async () => {
    const s = sign(a, "sign_in");
    expect((await post(s)).status).toBe(200);
    expect(await post(s)).toMatchObject({ status: 401, error: "Signature already used" });
  });
  it("rejects a message signed for another site", async () => expect((await post(sign(a, "sign_in", "", {}, { domain: "evil.test" }))).status).toBe(401));
  it("rejects smuggled fields", async () => expect((await post(sign(a, "follow", `${b.address}\nAction: sign_in`))).status).toBe(400));
});

describe("profile visibility", () => {
  const set = (w: W, visibility: string) => post(sign(w, "update_profile", "", { visibility, bio: "secret bio", display_name: "Ann" }));
  const view = (w: W, o: W) => post(sign(w, "view_profile", o.address));

  it("public: anyone", async () => { await set(a, "public"); expect(await view(b, a)).toMatchObject({ allowed: true, bio: "secret bio", portfolio: { collateral: 5 }, mainnet: { balances: { usd: 3 } }, activity: null }); });
  it("followers: only wallets following the owner", async () => {
    await set(a, "followers");
    readMainnet.mockClear();
    const denied = await view(b, a);
    expect(readMainnet).not.toHaveBeenCalled();
    expect(denied.allowed).toBe(false);
    expect(JSON.stringify(denied)).not.toMatch(/secret|portfolio|mainnet|activity|Ann/);
    await post(sign(b, "follow", a.address));
    expect((await view(b, a)).allowed).toBe(true);
  });
  it("following: only wallets the owner follows", async () => {
    await set(a, "following");
    await post(sign(b, "follow", a.address));
    expect((await view(b, a)).allowed).toBe(false);
    await post(sign(a, "follow", b.address));
    expect((await view(b, a)).allowed).toBe(true);
  });
  it("private: nobody but the owner", async () => {
    await set(a, "private");
    await post(sign(a, "follow", b.address)); await post(sign(b, "follow", a.address));
    expect((await view(b, a)).allowed).toBe(false);
    expect((await view(a, a)).allowed).toBe(true);
  });
  it("limits how many profiles one visitor can open per minute", async () => {
    const from = (ip: string) => action(new Request("http://x/api/action", { method: "POST", headers: { host: HOST, "x-real-ip": ip }, body: JSON.stringify(sign(b, "view_profile", a.address)) })).then((r) => r.status);
    for (let i = 0; i < 20; i++) expect(await from("1.1.1.1")).toBe(200);
    expect([await from("1.1.1.1"), await from("2.2.2.2")]).toEqual([429, 200]);
  });
  it("notifies the owner of views and blocked attempts, and logs views", async () => {
    await view(b, a);
    await set(a, "private");
    await view(b, a);
    const { notifications } = await inbox(a);
    expect(notifications.map((n: { kind: string; actor: string }) => [n.kind, n.actor])).toEqual([["profile_view_blocked", b.address], ["profile_view", b.address]]);
    expect((await h.db.query("select * from profile_views")).rows).toHaveLength(1);
  });
});

describe("abuse limits (audit low items)", () => {
  it("tokens need their own SESSION_SECRET of 32+ bytes; there is no fallback key", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => mac("x")).toThrow("SESSION_SECRET");
    vi.stubEnv("SESSION_SECRET", "short");
    expect(() => mac("x")).toThrow("SESSION_SECRET");
    expect((await post(sign(a, "sign_in"))).status).toBe(500);
    vi.stubEnv("SESSION_SECRET", "y".repeat(32));
    const before = mac("x");
    vi.stubEnv("SOLPERP_SUPABASE_SERVER_SECRET", "something else");
    expect(mac("x").equals(before)).toBe(true); // independent of the database secret
  });
  it("er/notify is rate limited per x-real-ip, and a spoofed x-forwarded-for does not reset it", async () => {
    const call = (h: Record<string, string>) => erNotify(new Request("http://x/api/er/notify", { method: "POST", headers: h, body: "{}" }));
    for (let i = 0; i < 30; i++) expect((await call({ "x-real-ip": "1.2.3.4", "x-forwarded-for": `9.9.9.${i}` })).status).toBe(400);
    expect((await call({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "8.8.8.8" })).status).toBe(429);
    expect((await call({ "x-real-ip": "5.6.7.8" })).status).toBe(400);
  });
  it("a wallet can send at most 20 messages a minute", async () => {
    for (let i = 0; i < 20; i++) expect((await post(sign(a, "send_message", b.address, { body: `m${i}` }))).status).toBe(200);
    expect((await post(sign(a, "send_message", b.address, { body: "one more" }))).status).toBe(429);
    expect((await h.db.query("select * from messages")).rows).toHaveLength(20);
    expect((await post(sign(b, "send_message", a.address, { body: "others still can" }))).status).toBe(200);
  });
  it("blocked views and re-follows do not flood the owner's notifications", async () => {
    await post(sign(a, "update_profile", "", { visibility: "private" }));
    for (let i = 0; i < 3; i++) await post(sign(b, "view_profile", a.address));
    for (let i = 0; i < 3; i++) { await post(sign(b, "follow", a.address)); await post(sign(b, "unfollow", a.address)); }
    const kinds = (await inbox(a)).notifications.map((n: { kind: string }) => n.kind).sort();
    expect(kinds).toEqual(["follow", "profile_view_blocked"]);
  });
  it("used nonces are pruned once they can no longer be replayed", async () => {
    await h.db.query("insert into used_nonces(nonce, wallet, created_at) values ('old', 'w', now() - interval '16 minutes'), ('recent', 'w', now() - interval '9 minutes')");
    await h.db.query(`do $$ begin for i in 1..2000 loop perform srv_use_nonce('test-server-secret', jsonb_build_object('nonce', 'n' || i, 'wallet', 'w')); end loop; end $$`);
    const left = (await h.db.query<{ nonce: string }>("select nonce from used_nonces where nonce in ('old', 'recent')")).rows.map((r) => r.nonce);
    expect(left).toEqual(["recent"]);
  });
});

describe("social", () => {
  it("follow is idempotent, unfollow works, cannot follow yourself", async () => {
    await post(sign(a, "follow", b.address)); await post(sign(a, "follow", b.address));
    expect((await h.db.query("select * from follows")).rows).toHaveLength(1);
    expect((await inbox(b)).notifications).toHaveLength(1);
    await post(sign(a, "unfollow", b.address));
    expect((await h.db.query("select * from follows")).rows).toHaveLength(0);
    expect((await post(sign(a, "follow", a.address))).status).toBe(400);
  });
  it("directory hides private profiles", async () => {
    await post(sign(a, "update_profile", "", { visibility: "private", display_name: "Hidden" }));
    const r = await peopleRoute.GET(new Request("http://x/api/people?q=hid", await session(b)));
    expect((await r.json()).people).toEqual([]);
  });
  it("chat: send, read, and only the two participants see it", async () => {
    await post(sign(a, "send_message", b.address, { body: "hi 'quoted' \n$1" }));
    const read = async (w: W, peer: W) => (await (await threadRoute.GET(new Request(`http://x/api/thread?with=${peer.address}`, await session(w)))).json()).messages;
    expect((await read(b, a))[0].body).toBe("hi 'quoted' \n$1");
    expect(await read(wallet(), a)).toEqual([]);
    expect((await inbox(b)).threads[0]).toMatchObject({ peer: a.address });
    expect((await post(sign(a, "send_message", b.address, { body: " " }))).status).toBe(400);
  });
  it("notifications need a session, forged ones fail, and can be marked read", async () => {
    expect((await inboxRoute.GET(new Request("http://x/api/inbox"))).status).toBe(401);
    const { headers } = await session(a);
    const forged = headers.authorization.replace(a.address, b.address);
    expect((await inboxRoute.GET(new Request("http://x/api/inbox", { headers: { authorization: forged } }))).status).toBe(401);
    await post(sign(b, "follow", a.address));
    await inboxRoute.POST(new Request("http://x/api/inbox", { method: "POST", headers }));
    expect((await inbox(a)).notifications[0].read).toBe(true);
  });
});

describe("Helius webhook", () => {
  const ix = perp.instructions(perp.getProgram(new Connection("http://localhost")));
  const key = (w: W) => new PublicKey(w.address);
  const sol = perp.MARKETS[0], position = { address: PublicKey.unique().toBase58(), market: sol.address };
  /** The same JSON shape Helius sends. `inner` puts the instruction behind another program. */
  const raw = (i: TransactionInstruction, { err = null as unknown, inner = false } = {}) => {
    const accountKeys = [...new Set([...i.keys.map((k) => k.pubkey.toBase58()), i.programId.toBase58(), PublicKey.default.toBase58()])];
    const at = (k: PublicKey) => accountKeys.indexOf(k.toBase58());
    const ours = { programIdIndex: at(i.programId), accounts: i.keys.map((k) => at(k.pubkey)), data: bs58.encode(i.data) };
    const other = { programIdIndex: at(PublicKey.default), accounts: [], data: "" };
    return { blockTime: 1, transaction: { signatures: ["sig"], message: { accountKeys, instructions: [inner ? other : ours] } }, meta: { err, innerInstructions: inner ? [{ index: 0, instructions: [ours] }] : [] } };
  };
  const deliver = async (txs: unknown, authorization = "hook-secret") => {
    const r = await webhook(new Request("http://x/api/helius-webhook", { method: "POST", headers: { authorization }, body: JSON.stringify(txs) }));
    await Promise.all(jobs.splice(0));
    return r.status;
  };
  const kinds = async (w: W) => (await inbox(w)).notifications.map((n: { kind: string; actor: string }) => [n.kind, n.actor]);
  const open = (w: W) => ix.open(key(w), sol, { id: perp.usd(1), long: true, size: perp.qty(2), margin: perp.usd(20) });
  const setTrader = (w: W, backup: PublicKey) => { traders[perp.traderPda(key(w)).toBase58()] = { wallet: key(w), backup }; };
  beforeEach(() => { vi.stubEnv("HELIUS_WEBHOOK_SECRET", "hook-secret"); });

  it("rejects a missing or wrong secret, also when none is configured", async () => {
    const tx = raw(await open(a));
    expect([await deliver([tx], ""), await deliver([tx], "wrong")]).toEqual([403, 403]);
    vi.stubEnv("HELIUS_WEBHOOK_SECRET", "");
    expect(await deliver([tx], "")).toBe(403);
    expect(await kinds(a)).toEqual([]);
  });
  it("position opened: one notification, even when delivered twice; failed transactions are ignored", async () => {
    expect(await deliver([raw(await open(a), { err: {} })])).toBe(200);
    expect(await kinds(a)).toEqual([]);
    await deliver([raw(await open(a))]); await deliver([raw(await open(a))]);
    expect(await kinds(a)).toEqual([["position_opened", a.address]]);
    expect((await inbox(a)).notifications[0].payload).toMatchObject({ sig: "sig", symbol: sol.symbol });
  });
  it("liquidation, also through another program", async () => {
    await deliver([raw(await ix.liquidate(key(b), position, key(a)), { inner: true })]);
    expect(await kinds(a)).toEqual([["liquidated", b.address]]);
  });
  it("sending: proposed to a stranger, instant to the backup", async () => {
    const tx = raw(await ix.proposeTransfer(key(a), position, key(b)));
    setTrader(a, PublicKey.default);
    await deliver([tx]);
    expect([await kinds(b), await kinds(a)]).toEqual([[["transfer_proposed", a.address]], [["transfer_started", b.address]]]);
    setTrader(a, key(b));
    await deliver([{ ...tx, transaction: { ...tx.transaction, signatures: ["sig2"] } }]);
    expect([(await kinds(b))[0], (await kinds(a))[0]]).toEqual([["position_received", a.address], ["position_sent", b.address]]);
  });
  it("rescue tells both wallets", async () => {
    setTrader(a, key(b)); setTrader(b, PublicKey.default);
    await deliver([raw(await ix.rescue(key(b), key(a), key(b), [position], true))]);
    expect([await kinds(a), await kinds(b)]).toEqual([[["rescued", b.address]], [["rescue_received", a.address]]]);
  });
  it("activity feed text depends on whose profile it is", async () => {
    const text = async (i: Promise<TransactionInstruction>, w: W) => { const r = describeEvent(decode(raw(await i) as never)[0], w.address); return r && [r.text, r.wallet]; };
    expect(await text(open(a), a)).toEqual([`Opened a long of 2 ${sol.symbol}`, undefined]);
    const liq = () => ix.liquidate(key(b), position, key(a));
    expect(await text(liq(), a)).toEqual([`${sol.symbol} position was liquidated by`, b.address]);
    expect(await text(liq(), b)).toEqual([`Liquidated a ${sol.symbol} position of`, a.address]);
    expect(await text(ix.deposit(key(a), perp.usd(1500)), a)).toEqual(["Deposited 1,500 mUSDC", undefined]);
    expect(await text(ix.proposeTransfer(key(a), position, key(b)), a)).toEqual([`Started a ${sol.symbol} position transfer to`, b.address]);
    expect(await text(ix.cancelTransfer(key(a), position, key(a)), a)).toEqual(["A position transfer was cancelled", undefined]);
    expect(await text(ix.setBackup(key(a), key(b)), a)).toBeNull();
  });
  it("ER open, close, and rescueInEr emit notifications and activity descriptions", async () => {
    setTrader(a, key(b));
    const erOpenIx = await ix.erOpen(key(a), key(a), sol, { id: perp.usd(1), long: true, size: perp.qty(2), margin: perp.usd(20) }, false);
    const erCloseIx = await ix.erClose(key(a), key(a), position, false);
    const rescueErIx = await ix.rescueInEr(key(b), key(a), [position], true);
    await deliver([raw(erOpenIx), { ...raw(rescueErIx), transaction: { ...raw(rescueErIx).transaction, signatures: ["sig-er-rescue"] } }]);
    expect(await kinds(a)).toEqual([["rescued", b.address], ["position_opened", a.address]]);
    expect(await kinds(b)).toEqual([["rescue_received", a.address]]);
    expect(describeEvent(decode(raw(erOpenIx) as never)[0], a.address)?.text).toBe(`Opened a long of 2 ${sol.symbol}`);
    expect(describeEvent(decode(raw(erCloseIx) as never)[0], a.address)?.text).toBe(`Closed a ${sol.symbol} position`);
    expect(describeEvent(decode(raw(rescueErIx) as never)[0], a.address)?.text).toBe("Moved funds to the backup wallet");
  });
});
