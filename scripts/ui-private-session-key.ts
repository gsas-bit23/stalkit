/** 1-click (session key) path in private mode through the real UI: approve a session key, start a private
 *  session (the session key creates, delegates and claims the slots), open and close with no wallet popup.
 *  APP_URL=http://localhost:3077 pnpm tsx scripts/ui-private-session-key.ts */
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { connection, deployer, fund, loadKey, send } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3077";
const file = "../solperp-notes/secrets/privacy-ui-1click.json";
if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const kp = loadKey(file);
if ((await connection.getBalance(kp.publicKey)) < 0.03e9) await send("fund 1-click wallet", [fund(kp.publicKey, 0.07)], deployer);
console.log(`wallet ${kp.publicKey.toBase58()}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 1300 } });
await ctx.addInitScript((k: string) => localStorage.setItem("burner:oneclick", k), JSON.stringify([...kp.secretKey]));
const page = await ctx.newPage();
const errors: string[] = [];
page.on("pageerror", (e: Error) => errors.push(e.message));
const signedByWallet: string[] = [];
await page.exposeFunction("__noteWalletSign", (s: string) => signedByWallet.push(s));
await page.goto(`${APP}/?burner=oneclick`);
const toast = page.getByRole("status");
const done = async (label: string, timeout = 180_000) => {
  await toast.filter({ hasText: new RegExp(`${label}.*: done|\\.$|Error|failed|expired`, "i") }).waitFor({ timeout });
  const t = await toast.innerText();
  if (!new RegExp(`${label}.*: done`).test(t)) throw new Error(`${label}: ${t}`);
  console.log(`✓ ${t.split("\n")[0]}`);
};
await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 30_000 });
await page.waitForTimeout(5000);
const faucet = page.getByRole("button", { name: "Get 1,000 test mUSDC" });
if (await faucet.isEnabled().catch(() => false)) { await faucet.click(); await done("Get test money"); }
const exitBtn = page.getByRole("button", { name: "Exit & settle to Solana" });
if (await exitBtn.isVisible().catch(() => false)) {
  await exitBtn.click();
  await page.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 300_000 });
  console.log("✓ exited the previous session first");
}
const approve = page.getByRole("button", { name: /Enable 1-click trading|Re-approve session key|Replace here/ }).first();
if (await approve.isVisible().catch(() => false)) { await approve.click(); await done("Approve session key"); }
await page.waitForTimeout(3000);
const start = page.getByRole("button", { name: "Start private session" });
if (await start.isVisible().catch(() => false)) await start.click();
await page.getByText(/Free slots/).waitFor({ timeout: 300_000 });
await page.getByText("MagicBlock · Private").first().waitFor({ timeout: 60_000 });
console.log("✓ private session started (slots created, delegated and claimed by the session key)");
await page.waitForTimeout(4000);
await page.locator(`[data-symbol="SOL"]:visible`).click();
await page.getByLabel("Margin", { exact: false }).first().fill("15");
const btn = page.getByRole("button", { name: /Open long \(private\) · 1-click/ }).first();
await btn.click({ timeout: 120_000 });
await done("Open long");
await page.waitForTimeout(5000);
await page.screenshot({ path: "/workspace/solperp-notes/privacy-full/oneclick-view.png" });
await page.getByRole("button", { name: "Close", exact: true }).first().click({ timeout: 60_000 });
await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
await done("Close position");
await page.waitForTimeout(4000);
await page.getByRole("button", { name: "Exit & settle to Solana" }).click({ timeout: 60_000 });
await page.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 300_000 });
console.log("✓ exited to Solana");
console.log(`page errors: ${errors.join("; ") || "none"}`);
await browser.close();
