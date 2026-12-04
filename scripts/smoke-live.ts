/** Smoke test for a deployed site: pages, signed API, privacy gate. Then screenshots with burner wallets.
 *  APP_URL=https://... pnpm tsx scripts/smoke-live.ts */
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { buildMessage, type Action } from "../lib/auth-message";

const APP = process.env.APP_URL!, OUT = process.env.SHOTS || "../solperp-notes/shots";
const host = new URL(APP).host;
const [a, b] = [Keypair.generate(), Keypair.generate()];
const A = a.publicKey.toBase58(), B = b.publicKey.toBase58();
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/smoke-wallets.json`, JSON.stringify([A, B]));

async function act(k: Keypair, action: Action, target = "", data: object = {}) {
  const message = buildMessage({ action, target, data: JSON.stringify(data), domain: host, time: Date.now(), nonce: crypto.randomUUID() });
  const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), k.secretKey));
  const r = await fetch(`${APP}/api/action`, { method: "POST", body: JSON.stringify({ wallet: k.publicKey.toBase58(), message, signature }) });
  return { status: r.status, ...(await r.json()) };
}
for (const p of ["/", "/people", "/messages", "/notifications", "/security", "/profile"]) assert.equal((await fetch(APP + p)).status, 200, p);
console.log("✓ pages load publicly");
assert.equal((await act(a, "update_profile", "", { display_name: "Smoke test", visibility: "followers" })).status, 200);
assert.equal((await act(b, "view_profile", A)).allowed, false);
await act(b, "follow", A);
const seen = await act(b, "view_profile", A);
assert.equal(seen.allowed, true);
console.log("✓ followers-only gate works; on-chain portfolio read:", seen.portfolio ? "ok" : "unavailable");
assert.equal((await act(b, "send_message", A, { body: "Hello from the smoke test" })).status, 200);
const { session } = await act(a, "sign_in");
const inbox = await (await fetch(`${APP}/api/inbox`, { headers: { authorization: `Bearer ${session}` } })).json();
assert.deepEqual(inbox.notifications.map((n: { kind: string }) => n.kind), ["message", "profile_view", "follow", "profile_view_blocked"]);
console.log("✓ notifications and messages arrive");

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e: Error) => console.log("PAGE ERROR", e.message));
const shot = async (name: string) => { await page.waitForTimeout(3500); await page.screenshot({ path: `${OUT}/${name}.png` }); };
await page.goto(APP); await shot("live-01-trade");
await page.goto(`${APP}/profile/${A}`); await shot("live-02-profile-gate");
await page.goto(`${APP}/security`); await shot("live-03-security");
await ctx.addInitScript((k: string) => localStorage.setItem("burner:smoke", k), JSON.stringify([...a.secretKey]));
await page.goto(`${APP}/notifications?burner=smoke`);
await page.getByRole("button", { name: "Sign in with wallet" }).click();
await page.getByText("just viewed your profile").waitFor(); await shot("live-04-notifications");
await page.goto(`${APP}/messages?with=${B}`); await page.getByText("Hello from the smoke test").first().waitFor(); await shot("live-05-messages");
await browser.close();
console.log("✓ live screenshots saved");
