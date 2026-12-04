/** Calls the real route handlers. Only the network is replaced: SQL runs in an in-process Postgres
 *  through the same wrapper the production RPC uses, and on-chain reads are stubbed. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { buildMessage, type Action, type Signed } from "../lib/auth-message";

const h = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock("server-only", () => ({}));
vi.mock("../lib/server/db", () => ({
  sql: async (q: string, p: object = {}) =>
    ((await h.db.query(`with t as (${q}) select coalesce(jsonb_agg(t),'[]') as r from t`.replaceAll("$1", "$1::jsonb"), [JSON.stringify(p)])).rows[0] as { r: unknown[] }).r,
}));
vi.mock("../lib/server/portfolio", () => ({ readPortfolio: async () => ({ positions: [{ size: 1 }], collateral: 5 }) }));

const action = (await import("../app/api/action/route")).POST;
const inboxRoute = await import("../app/api/inbox/route");
const threadRoute = await import("../app/api/thread/route");
const peopleRoute = await import("../app/api/people/route");
const HOST = "app.test";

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
  h.db = new PGlite();
  await h.db.exec(readFileSync("tests/schema.sql", "utf8"));
  [a, b] = [wallet(), wallet()];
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

  it("public: anyone", async () => { await set(a, "public"); expect(await view(b, a)).toMatchObject({ allowed: true, bio: "secret bio", portfolio: { collateral: 5 } }); });
  it("followers: only wallets following the owner", async () => {
    await set(a, "followers");
    const denied = await view(b, a);
    expect(denied.allowed).toBe(false);
    expect(JSON.stringify(denied)).not.toMatch(/secret|portfolio|Ann/);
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
  it("notifies the owner of views and blocked attempts, and logs views", async () => {
    await view(b, a);
    await set(a, "private");
    await view(b, a);
    const { notifications } = await inbox(a);
    expect(notifications.map((n: { kind: string; actor: string }) => [n.kind, n.actor])).toEqual([["profile_view_blocked", b.address], ["profile_view", b.address]]);
    expect((await h.db.query("select * from profile_views")).rows).toHaveLength(1);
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
