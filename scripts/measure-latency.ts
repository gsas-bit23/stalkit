/** Measures click-to-confirmed trade latency on live devnet trades through the real UI.
 *  Reuses ../solperp-notes/secrets/ui-burner.json so deployer SOL is not wasted.
 *  APP_URL=https://stalkit.vercel.app pnpm tsx scripts/measure-latency.ts [--er] BTC ETH SOL BTC ETH */
import { createRequire } from "node:module";
import { existsSync, writeFileSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection, deployer, fund, loadKey, send } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "https://stalkit.vercel.app";
const args = process.argv.slice(2);
const useEr = args.includes("--er");
const pairs = args.filter((a) => a !== "--er");
if (!pairs.length) pairs.push("BTC", "ETH", "SOL", "BTC", "ETH");

const file = "../solperp-notes/secrets/ui-burner.json";
if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const wallet = loadKey(file);
if ((await connection.getBalance(wallet.publicKey)) < 0.015e9) {
  await send("fund burner with 0.03 SOL", [fund(wallet.publicKey, 0.03)], deployer);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 1150 } });
await ctx.addInitScript((k: string) => localStorage.setItem("burner:tester", k), JSON.stringify([...wallet.secretKey]));
const page = await ctx.newPage();

const problems: string[] = [];
page.on("pageerror", (e: Error) => problems.push(e.message));
const rpcHosts = new Set<string>();
const leakedUrls: string[] = [];
page.on("request", (r: { method(): string; url(): string; postData(): string | null }) => {
  const u = r.url();
  if (/helius|api-key=/i.test(u)) leakedUrls.push(u.replace(/api-key=\S+/gi, "api-key=***"));
  if (r.method() === "POST" && r.postData()?.includes("jsonrpc")) rpcHosts.add(new URL(u).host + new URL(u).pathname);
});

// Track latest prefetched signed prices from /api/oracle/price
const latestPrice = new Map<string, { publish_time: number; account?: string; seenAt: number }>();
page.on("response", async (res: { url(): string; ok(): boolean; json(): Promise<unknown> }) => {
  if (!res.url().includes("/api/oracle/price") || !res.ok()) return;
  const data = await res.json().catch(() => null);
  const items = Array.isArray(data) ? data : data ? [data] : [];
  for (const p of items) {
    if (p?.symbol && typeof p.publish_time === "number") {
      latestPrice.set(p.symbol, { publish_time: p.publish_time, account: p.account, seenAt: Date.now() });
    }
  }
});

await page.goto(`${APP}/trade?burner=tester`);
console.log(`${APP}: "${await page.title()}", wallet ${wallet.publicKey}`);
const toast = page.getByRole("status");
const waitDone = async (label: string) => {
  await toast.filter({ hasText: new RegExp(`${label}: done|\\.$|Error|failed|expired`, "i") }).waitFor({ timeout: 120_000 });
  const text = await toast.innerText();
  if (!text.includes(`${label}: done`)) throw new Error(`${label}: ${text}`);
  return toast.getByRole("link", { name: "View" }).getAttribute("href");
};

const faucet = page.getByRole("button", { name: "Get 1,000 test mUSDC" });
await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 30_000 });
// Wait for initial prefetch (signed prices + blockhash + fee)
await page.waitForTimeout(3500);
if (await faucet.isEnabled().catch(() => false)) {
  await faucet.click();
  console.log("✓ test money", await waitDone("Get test money"));
  await page.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
  await page.waitForTimeout(1500);
}

if (useEr) {
  const startErBtn = page.getByRole("button", { name: "Start Fast Mode session" });
  if (await startErBtn.isVisible().catch(() => false)) {
    await startErBtn.click();
    await page.getByText("ER active").waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
    await page.waitForTimeout(1000);
  }
} else {
  const baseTab = page.getByRole("tab", { name: "Use standard Solana" });
  if (await baseTab.isVisible().catch(() => false)) await baseTab.click();
}

type Result = { pair: string; latencyMs: number; priceAgeSec: number; optimisticSeen: boolean; tx: string; account?: string };
const results: Result[] = [];

for (const pair of pairs) {
  await page.getByRole("tab", { name: new RegExp(`^${pair}\\b`) }).click();
  await page.getByLabel("Margin", { exact: false }).first().fill("10");
  await page.waitForTimeout(300);

  const snap = latestPrice.get(pair);
  const priceAgeSec = snap ? Math.max(0, Math.round(Date.now() / 1000 - snap.publish_time)) : -1;
  const openBtn = page.getByRole("button", { name: /^Open long/ }).first();

  const t0 = performance.now();
  await openBtn.click({ timeout: 30_000 });
  const optimisticSeen = await page.getByText("Pending…").first().waitFor({ timeout: 1500 }).then(() => true, () => false);
  const tx = (await waitDone("Open long")) ?? "";
  const latencyMs = Math.round(performance.now() - t0);

  results.push({ pair, latencyMs, priceAgeSec, optimisticSeen, tx, account: snap?.account });
  console.log(`✓ ${pair.padEnd(4)} ${String(latencyMs).padStart(5)} ms | price age ${String(priceAgeSec).padStart(2)}s | optimistic=${optimisticSeen ? "yes" : "no"} | ${tx}`);
  await page.getByRole("button", { name: "Dismiss" }).click().catch(() => {});
  await page.waitForTimeout(800);
}

await browser.close();

const sorted = results.map((r) => r.latencyMs).sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];
const deployerSol = (await connection.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL;
const burnerSol = (await connection.getBalance(wallet.publicKey)) / LAMPORTS_PER_SOL;

console.log("\n--- SUMMARY ---");
console.log(`Trades: ${results.length} | min=${sorted[0]} ms | median=${median} ms | max=${sorted[sorted.length - 1]} ms`);
console.log(`Price ages: ${results.map((r) => `${r.pair}:${r.priceAgeSec}s`).join(", ")}`);
console.log(`RPC hosts: ${[...rpcHosts].join(", ")}`);
console.log(`Leaked Helius/key URLs: ${leakedUrls.length}`);
console.log(`Page errors: ${problems.join("; ") || "none"}`);
console.log(`Deployer SOL: ${deployerSol.toFixed(6)} | Burner SOL: ${burnerSol.toFixed(6)}`);
