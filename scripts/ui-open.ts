/** Opens a small long per pair through the real UI with a burner wallet, and screenshots the result.
 *  APP_URL=https://... SHOT=file.png pnpm tsx scripts/ui-open.ts SOL ETH */
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { connection, deployer, fund, loadKey, send } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3100", SHOT = process.env.SHOT || "../solperp-notes/shots/ui-open.png";
const pairs = process.argv.length > 2 ? process.argv.slice(2) : ["SOL"];

// One reusable wallet, so its devnet SOL is not thrown away after each run.
const file = "../solperp-notes/secrets/ui-burner.json";
if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const wallet = loadKey(file);
if ((await connection.getBalance(wallet.publicKey)) < 0.015e9) await send("fund burner with 0.03 SOL", [fund(wallet.publicKey, 0.03)], deployer);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 1150 } });
await ctx.addInitScript((k: string) => localStorage.setItem("burner:tester", k), JSON.stringify([...wallet.secretKey]));
const page = await ctx.newPage();
const problems: string[] = [];
page.on("pageerror", (e: Error) => problems.push(e.message));
const rpcHosts = new Set<string>();
page.on("request", (r: { method(): string; url(): string; postData(): string | null }) => { if (r.method() === "POST" && r.postData()?.includes("jsonrpc")) rpcHosts.add(new URL(r.url()).host + new URL(r.url()).pathname); });

await page.goto(`${APP}/trade?burner=tester`);
console.log(`${APP}: "${await page.title()}", wallet ${wallet.publicKey}`);
const toast = page.getByRole("status");
const click = (name: string | RegExp) => page.getByRole("button", { name }).first().click({ timeout: 30_000 });
const done = async (label: string) => {
  await toast.filter({ hasText: new RegExp(`${label}: done|\\.$|Error|failed|expired`, "i") }).waitFor({ timeout: 120_000 });
  if (!(await toast.innerText()).includes(`${label}: done`)) throw new Error(`${label}: ${await toast.innerText()}`);
  return toast.getByRole("link", { name: "View" }).getAttribute("href");
};

const faucet = page.getByRole("button", { name: "Get 1,000 test mUSDC" });
await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 30_000 });
await page.waitForTimeout(4000);
if (await faucet.isEnabled().catch(() => false)) { await faucet.click(); console.log("✓ test money", await done("Get test money")); }
for (const pair of pairs) {
  await page.getByRole("tab", { name: new RegExp(`^${pair}\\b`) }).click();
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await click("Open long");
  console.log(`✓ ${pair} long opened`, await done("Open long"));
  await page.getByRole("button", { name: "Dismiss" }).click();
}
await page.waitForTimeout(2500);
await page.screenshot({ path: SHOT });
console.log(`screenshot ${SHOT}\nRPC hosts used by the browser: ${[...rpcHosts].join(", ")}\npage errors: ${problems.join("; ") || "none"}`);
await browser.close();
