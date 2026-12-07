/** Private positions through the real UI with burner wallets, against a local production build of this branch.
 *  Owner: start a private session, open a SOL long, screenshot. Outsider: open the owner's profile, sign in to the
 *  private rollup, screenshot the hidden placeholder. Then the owner closes and exits to Solana.
 *  APP_URL=http://localhost:3077 pnpm tsx scripts/ui-private-positions.ts */
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { connection, deployer, fund, loadKey, send } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3077";
const OUT = "/workspace/solperp-notes/privacy-full";
const key = (name: string) => {
  const file = `../solperp-notes/secrets/${name}.json`;
  if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return loadKey(file);
};
const owner = key("privacy-ui-owner"), outsider = key("privacy-ui-outsider");
for (const [k, sol] of [[owner, 0.06], [outsider, 0.01]] as const) if ((await connection.getBalance(k.publicKey)) < sol * 0.5e9) await send(`fund ${k.publicKey.toBase58().slice(0, 6)}`, [fund(k.publicKey, sol)], deployer);
console.log(`owner ${owner.publicKey.toBase58()} outsider ${outsider.publicKey.toBase58()}`);

const browser = await chromium.launch();
async function open(name: string, kp: Keypair, path: string) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1200 } });
  await ctx.addInitScript(([n, k]: string[]) => localStorage.setItem(`burner:${n}`, k), [name, JSON.stringify([...kp.secretKey])]);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  // Tokens must never reach our server: fail loudly if any request to the app carries one.
  page.on("request", (r: { url(): string; postData(): string | null; headers(): Record<string, string> }) => {
    if (r.url().startsWith(APP) && /token=|"token"/.test(`${r.url()} ${r.postData() ?? ""}`)) errors.push(`TOKEN SENT TO APP SERVER: ${r.url()}`);
  });
  await page.goto(`${APP}${path}${path.includes("?") ? "&" : "?"}burner=${name}`);
  return { page, errors };
}
const waitToast = async (page: any, label: string, timeout = 180_000) => {
  const toast = page.getByRole("status");
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await toast.filter({ hasText: new RegExp(`${esc}.*: done|\\.$|Error|failed|expired|not allowed`, "i") }).waitFor({ timeout });
  const t: string = await toast.innerText();
  if (!new RegExp(`${esc}.*: done`).test(t)) throw new Error(`${label}: ${t}`);
  console.log(`✓ ${label}`);
};

// ---- owner
const { page: o, errors: oErr } = await open("owner", owner, "/");
await o.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 30_000 });
await o.waitForTimeout(4000);
const faucet = o.getByRole("button", { name: "Get 1,000 test mUSDC" });
const freeText = await o.getByText("Free collateral", { exact: true }).first().locator("xpath=..").innerText();
const free = Number(freeText.replace(/[^0-9.]/g, "")) || 0;
if (free < 100 && (await faucet.isEnabled().catch(() => false))) { await faucet.click(); await waitToast(o, "Get test money"); }
const start = o.getByRole("button", { name: "Start private session" });
if (await start.isVisible().catch(() => false)) {
  await start.click();
  await o.getByText(/Free slots/).waitFor({ timeout: 240_000 });
  console.log("✓ private session started");
}
await o.getByText("MagicBlock · Private").first().waitFor({ timeout: 60_000 });
await o.waitForTimeout(3000);
await o.locator(`[data-symbol="SOL"]:visible`).click();
await o.getByLabel("Margin", { exact: false }).first().fill("20");
await o.getByRole("button", { name: /Open long/ }).first().click({ timeout: 120_000 }).catch(async (e: Error) => { await o.screenshot({ path: "/tmp/ui-fail.png" }); throw e; });
await waitToast(o, "Open long");
await o.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
await o.waitForTimeout(6000);
await o.screenshot({ path: `${OUT}/owner-view.png` });
console.log(`screenshot ${OUT}/owner-view.png`);

// ---- outsider looks at the owner's profile
const { page: x, errors: xErr } = await open("outsider", outsider, `/profile/${owner.publicKey.toBase58()}`);
await x.getByRole("button", { name: "Sign to view" }).click({ timeout: 30_000 });
await x.getByRole("button", { name: "Sign in to the private rollup" }).click({ timeout: 60_000 });
await x.getByTestId("private-hidden").waitFor({ timeout: 60_000 });
await x.waitForTimeout(1500);
await x.screenshot({ path: `${OUT}/outsider-view.png` });
console.log(`screenshot ${OUT}/outsider-view.png`);

// ---- owner reveals the position to one viewer from the Profile page, wired to the visibility setting
const viewer = key("privacy-ui-viewer");
await o.goto(`${APP}/profile?burner=owner`);
await o.getByRole("button", { name: "Sign in with wallet" }).click({ timeout: 30_000 }).catch(() => {});
await o.getByLabel("Add a wallet").fill(viewer.publicKey.toBase58(), { timeout: 30_000 });
await o.getByRole("button", { name: "Add", exact: true }).click();
await o.getByRole("button", { name: "Sync to chain" }).click({ timeout: 60_000 });
await waitToast(o, "Update who can see your positions");
const { page: v, errors: vErr } = await open("viewer", viewer, `/profile/${owner.publicKey.toBase58()}`);
await v.getByRole("button", { name: "Sign to view" }).click({ timeout: 30_000 });
await v.getByRole("button", { name: "Sign in to the private rollup" }).click({ timeout: 60_000 });
await v.getByText("The owner shared these with your wallet.").waitFor({ timeout: 60_000 });
await v.waitForTimeout(1500);
await v.screenshot({ path: `${OUT}/viewer-view.png` });
console.log(`screenshot ${OUT}/viewer-view.png (viewer ${viewer.publicKey.toBase58()} sees the shared position)`);
// The outsider still sees nothing.
await x.reload();
await x.getByRole("button", { name: "Sign to view" }).click({ timeout: 30_000 });
await x.getByTestId("private-hidden").waitFor({ timeout: 60_000 });
console.log("✓ outsider still hidden after the viewer grant");
xErr.push(...vErr);

// ---- owner closes and exits
await o.goto(`${APP}/?burner=owner`);
await o.getByText("MagicBlock · Private").first().waitFor({ timeout: 60_000 });
await o.waitForTimeout(5000);
await o.bringToFront();
await o.getByRole("button", { name: "Close", exact: true }).first().click({ timeout: 30_000 });
await o.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
await waitToast(o, "Close position");
await o.waitForTimeout(4000);
await o.getByRole("button", { name: "Exit & settle to Solana" }).click({ timeout: 60_000 });
await o.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 240_000 });
console.log("✓ exited private session to Solana");
console.log(`page errors: owner ${oErr.join("; ") || "none"} | outsider ${xErr.join("; ") || "none"}`);
await browser.close();
