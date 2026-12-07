/** Phase 1.1b/1.2 proof against the local production build: markets table on /trade + Private/Fast/Standard
 *  selector. Uses the v2 devnet burner (loaded into localStorage, never printed).
 *  APP_URL=http://localhost:3077 STEPS=shots,trade,video npx tsx scripts/ui-table-trade.ts
 *  STEPS=fast runs only the Fast SOL open → close → Exit & settle leg and asserts the trader PDA is back on the program. */
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { connection, loadKey } from "./lib";
import { PROGRAM_ID, traderPda } from "../lib/perp";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3077", DIR = "/workspace/solperp-notes/v2/shots";
const STEPS = new Set((process.env.STEPS || "shots,trade,video").split(","));
const key = loadKey("/workspace/solperp-notes/secrets/v2-hermes-trader.json");
const sizes = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } } as const;
const browser = await chromium.launch();
const problems: string[] = [];
const links: string[] = [];

type Page = any; // playwright types come from the shared node_modules
async function context(name: keyof typeof sizes, extra: Record<string, unknown> = {}) {
  const ctx = await browser.newContext({ viewport: sizes[name], deviceScaleFactor: name === "mobile" ? 2 : 1, ...extra });
  await ctx.addInitScript(([k]: [string]) => localStorage.setItem("burner:v2", k), [JSON.stringify([...key.secretKey])]);
  const page: Page = await ctx.newPage();
  page.on("pageerror", (e: Error) => problems.push(`${name}: ${e.message}`));
  return { ctx, page };
}
const shot = async (page: Page, n: string, name: string, fullPage = false) => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${DIR}/table-trade-${n}-${name}.png`, fullPage });
  console.log(`✓ table-trade-${n}-${name}.png`);
};
const rowOf = (page: Page, sym: string) => page.locator(`[data-symbol="${sym}"]:visible`);
const waitRows = (page: Page) => rowOf(page, "SOL").first().waitFor({ timeout: 45_000 });
const mode = (page: Page, m: string) => page.locator(`[data-testid=mode-selector] [data-mode=${m}]`);

async function toastDone(page: Page, label: string, timeout = 180_000) {
  const toast = page.getByRole("status");
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await toast.filter({ hasText: new RegExp(`${esc}: done|Error|failed|expired|rejected`, "i") }).waitFor({ timeout });
  const t: string = await toast.innerText();
  if (!new RegExp(`${esc}: done`).test(t)) throw new Error(`${label}: ${t}`);
  const href = await toast.getByRole("link", { name: "View" }).getAttribute("href").catch(() => null);
  if (href) links.push(`${label}: ${href}`);
  console.log(`✓ ${label}${href ? ` ${href}` : ""}`);
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 3000 }).catch(() => {});
  return href;
}

if (STEPS.has("shots")) {
  for (const name of ["desktop", "mobile"] as const) {
    const { ctx, page } = await context(name);
    await page.goto(`${APP}/trade?burner=v2&mode=standard`);
    await waitRows(page);
    await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(4000);
    await shot(page, "top", name);
    // Sticky header check: scroll so the table body passes under the nav.
    if (name === "desktop") {
      await page.evaluate(() => window.scrollTo(0, 260));
      await page.waitForTimeout(600);
      const stuck = await page.evaluate(() => {
        const th = document.querySelector("table thead th") as HTMLElement | null, nav = document.querySelector("header[data-app-nav]") as HTMLElement | null;
        return th && nav ? Math.abs(th.getBoundingClientRect().top - nav.getBoundingClientRect().bottom) : -1;
      });
      console.log(`${name} sticky thead offset from nav bottom: ${stuck}px`);
      if (stuck < 0 || stuck > 3) problems.push(`${name}: sticky thead off by ${stuck}px`);
      await shot(page, "sticky", name);
      await page.evaluate(() => window.scrollTo(0, 0));
    } else {
      await page.evaluate(() => window.scrollTo(0, 500));
      await shot(page, "scrolled", name);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    // Selector in each mode
    for (const m of ["private", "fast", "standard"]) {
      await page.goto(`${APP}/trade?burner=v2&market=SOL&mode=${m}`);
      await waitRows(page);
      await page.waitForTimeout(3000);
      const checked = await mode(page, m).getAttribute("aria-checked");
      const url = page.url();
      console.log(`${name} ?mode=${m}: selector checked=${checked} url=${url.replace(APP, "")}`);
      if (checked !== "true") problems.push(`${name}: ?mode=${m} not preselected`);
      await page.locator("#ticket").scrollIntoViewIfNeeded();
      await page.locator("[data-testid=mode-selector] summary").click();
      await page.locator("#ticket").evaluate((el: HTMLElement) => el.scrollIntoView({ block: "start" }));
      await shot(page, `mode-${m}`, name);
    }
    // Gated market in Fast: whichever live market the rollup cannot price right now (measured, not hardcoded)
    await page.goto(`${APP}/trade?burner=v2&mode=fast`);
    await waitRows(page);
    await page.getByRole("button", { name: /Show all \d+ markets/ }).first().click().catch(() => {});
    await page.locator('[data-status="standard-only"]:visible').first().waitFor({ timeout: 45_000 }).catch(() => {});
    const gatedRows: string[] = await page.locator('[data-status="standard-only"]:visible').evaluateAll((els: HTMLElement[]) =>
      els.map((e) => e.dataset.symbol ?? "").filter(Boolean));
    console.log(`${name} rows marked Standard only in Fast: ${gatedRows.join(", ") || "none"}`);
    const gsym = gatedRows[0];
    if (!gsym) problems.push(`${name}: no Standard-only rows in Fast`);
    else {
      await page.goto(`${APP}/trade?burner=v2&market=${gsym}&mode=fast`);
      await waitRows(page);
      const reason = page.getByTestId("mode-gate-reason");
      const gated = await reason.waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
      console.log(`${name} ${gsym} in Fast gated: ${gated}${gated ? ` — "${await reason.innerText()}"` : ""}`);
      console.log(`${name} fast segment disabled: ${await mode(page, "fast").isDisabled()}, private: ${await mode(page, "private").isDisabled()}`);
      if (!gated) problems.push(`${name}: ${gsym} not gated in Fast`);
      await page.waitForTimeout(1000);
      await shot(page, "gated-fast-table", name);
      await page.locator("#ticket").evaluate((el: HTMLElement) => el.scrollIntoView({ block: "start" }));
      await shot(page, "gated-fast-ticket", name);
    }
    // Landing teaser
    await page.goto(`${APP}/`);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.locator("#markets [data-symbol]:visible").first().waitFor({ timeout: 45_000 }).catch(() => {});
    await page.evaluate(() => document.getElementById("markets")?.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(3500);
    await page.locator("#markets").screenshot({ path: `${DIR}/table-trade-landing-teaser-${name}.png` });
    console.log(`✓ table-trade-landing-teaser-${name}.png`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) problems.push(`${name}: landing overflows by ${overflow}px`);
    await ctx.close();
  }
}

if (STEPS.has("trade") || STEPS.has("fast")) {
  const { ctx, page } = await context("desktop");
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${APP}/trade?burner=v2&mode=standard`);
  await waitRows(page);
  await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 45_000 });
  await page.waitForTimeout(5000);
  // Leave any leftover rollup session first.
  const exit = page.getByRole("button", { name: /Exit (&|and) settle/ });
  if (await exit.isVisible().catch(() => false)) { await exit.click(); await page.getByText(/Settled to Solana: done|Settle ER market deltas: done/).waitFor({ timeout: 240_000 }); console.log("✓ left previous session"); }
  const faucet = page.getByRole("button", { name: "Get 1,000 test mUSDC" });
  const freeText: string = await page.getByText("Free collateral", { exact: true }).first().locator("xpath=..").innerText();
  if ((Number(freeText.replace(/[^0-9.]/g, "")) || 0) < 100 && (await faucet.isEnabled().catch(() => false))) { await faucet.click(); await toastDone(page, "Get test money"); }

  if (STEPS.has("trade")) {
  // --- Standard: pick BTC from the table's Trade button, open + close
  await rowOf(page, "BTC").getByRole("button", { name: "Trade" }).click();
  await page.waitForTimeout(800);
  if (!page.url().includes("market=BTC")) problems.push(`URL not synced to BTC: ${page.url()}`);
  if ((await rowOf(page, "BTC").getAttribute("data-selected")) !== "true") problems.push("BTC row not highlighted");
  await page.getByRole("heading", { level: 1, name: /Bitcoin/i }).waitFor({ timeout: 10_000 });
  console.log(`✓ BTC selected via table (url ${page.url().replace(APP, "")})`);
  if ((await mode(page, "standard").getAttribute("aria-checked")) !== "true") problems.push("Standard not selected");
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await page.getByRole("button", { name: /^Open long/ }).first().click({ timeout: 120_000 });
  await toastDone(page, "Open long");
  const btcRow = page.locator("tr", { hasText: /Long .* BTC/ }).first();
  await btcRow.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
  await toastDone(page, "Close position");
  }

  // --- Fast: select via the ticket segment, start session, pick SOL from table row click, open + close, settle
  await mode(page, "fast").click();
  await rowOf(page, "SOL").click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Start Fast session" }).click({ timeout: 30_000 });
  await page.getByText(/Free slots/).waitFor({ timeout: 240_000 });
  await page.getByText("MagicBlock · Fast").first().waitFor({ timeout: 60_000 });
  console.log("✓ Fast session started");
  await page.waitForTimeout(3000);
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await page.getByRole("button", { name: /^Open long.*\(ER\)/ }).first().click({ timeout: 120_000 });
  await toastDone(page, "Open long");
  const lat = await page.locator("[data-testid=mode-selector]").innerText();
  console.log(`selector after Fast open: ${lat.split("\n").slice(0, 2).join(" | ")}`);
  await page.waitForTimeout(3000);
  const solRow = page.locator("tr", { hasText: /Long .* SOL/ }).first();
  await solRow.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
  await toastDone(page, "Close position");
  await page.screenshot({ path: `${DIR}/table-trade-fast-done-desktop.png` });
  await page.getByRole("button", { name: /Exit (&|and) settle/ }).click({ timeout: 30_000 });
  await page.getByText(/Settled to Solana: done|Settle ER market deltas: done/).waitFor({ timeout: 240_000 });
  console.log("✓ Fast session settled to Solana");
  // The trader account must be owned by the Stalkit program again (undelegated), not the delegation program.
  const tPda = traderPda(key.publicKey);
  let owner = "";
  for (let i = 0; i < 30; i++) {
    owner = (await connection.getAccountInfo(tPda, "confirmed"))?.owner.toBase58() ?? "missing";
    if (owner === PROGRAM_ID.toBase58()) break;
    await page.waitForTimeout(2000);
  }
  console.log(`trader PDA ${tPda.toBase58()} owner: ${owner} (${owner === PROGRAM_ID.toBase58() ? "Stalkit program ✓" : "NOT Stalkit program"})`);
  console.log(`  https://explorer.solana.com/address/${tPda.toBase58()}?cluster=devnet`);
  if (owner !== PROGRAM_ID.toBase58()) problems.push(`trader PDA owner after settle is ${owner}, expected ${PROGRAM_ID.toBase58()}`);
  await ctx.close();
}

if (STEPS.has("video")) {
  const tmp = "/tmp/table-trade-video";
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const { ctx, page } = await context("desktop", { recordVideo: { dir: tmp, size: { width: 1440, height: 900 } } });
  await page.goto(`${APP}/trade?mode=standard`);
  await waitRows(page);
  await page.waitForTimeout(9500);
  await ctx.close();
  const f = readdirSync(tmp).find((x) => x.endsWith(".webm"));
  if (f) { copyFileSync(`${tmp}/${f}`, `${DIR}/table-trade-flash.webm`); console.log("✓ table-trade-flash.webm"); }
}

console.log(`tx links:\n${links.join("\n") || "(none)"}`);
console.log(`problems: ${problems.join("; ") || "none"}`);
await browser.close();
if (problems.length) process.exitCode = 1;
