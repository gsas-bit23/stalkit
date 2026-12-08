/** Regression through the real UI (local production build) with the v2 devnet burner (never printed).
 *  STEPS=private: selector → MagicBlock · Private → Start private session → open SOL long → close → Exit & settle,
 *    screenshots shots/regression-private-*-{1440,390}.png, then asserts the trader PDA is owned by the program again.
 *  STEPS=rollup: Fast-only market (ROLLUP_SYMBOL, default HYPE): Standard unavailable, Fast session, open, Exit & settle
 *    blocked while it is open, close, exit.
 *  STEPS=standard: Standard open/close on a market whose devnet Pyth push account is stale (SYMBOL, default JUP),
 *    expecting the client to post a fresh Wormhole-verified Pyth update ("fresh Pyth price posted").
 *  STEPS=social: two fresh burners A and B (funded by the deployer, thrown away after). A sends a position to B:
 *    B sees it locked by the timelock, A cancels (ACCEPT=1: wait out the timelock and B accepts instead). A sets B
 *    as backup, sends a position (instant), opens another, B rescues everything, B closes all.
 *  APP_URL=http://localhost:3077 STEPS=private,standard SYMBOL=JUP npx tsx scripts/ui-regression.ts
 *  Optional: NOTES (default ../solperp-notes), PLAYWRIGHT_FROM (a node_modules dir with playwright, default this
 *  project's), CHROMIUM (browser executable, when the installed one does not match playwright's revision). */
import { createRequire } from "node:module";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection, deployer, fund, loadKey, send } from "./lib";
import { PROGRAM_ID, traderPda } from "../lib/perp";

const NOTES = process.env.NOTES || "../solperp-notes";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${process.cwd()}/node_modules/`)("playwright");
const APP = process.env.APP_URL || "http://localhost:3077", DIR = `${NOTES}/v2/shots`;
const STEPS = new Set((process.env.STEPS || "private,standard").split(","));
const SYMBOL = process.env.SYMBOL || "JUP";
/** Market for the Private step (HYPE works without the server's signed prices, e.g. on a local build without RPC keys). */
const PRIVATE_SYMBOL = process.env.PRIVATE_SYMBOL || "SOL";
const key = loadKey(`${NOTES}/secrets/v2-hermes-trader.json`);
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const problems: string[] = [], links: string[] = [];
type Page = any;

async function context(k: Keypair = key, name = "v2") {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(([slot, v]: [string, string]) => localStorage.setItem(slot, v), [`burner:${name}`, JSON.stringify([...k.secretKey])]);
  // CSP violations (report-only or enforced) count as problems, so a regression run also checks the policy.
  await ctx.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.log(`CSP violation: ${e.effectiveDirective} ${e.blockedURI} (${e.disposition})`)));
  // Every toast text, so a failed step shows its error in the log even after the toast is gone.
  await ctx.addInitScript(() => {
    let last = "";
    setInterval(() => { const t = (document.querySelector("[role=status]") as HTMLElement | null)?.innerText.split("\n")[0] ?? ""; if (t && t !== last) console.log(`toast ${t}`); last = t; }, 100);
  });
  const page: Page = await ctx.newPage();
  page.on("pageerror", (e: Error) => problems.push(e.message));
  page.on("console", (m: { text(): string }) => {
    const t = m.text();
    if (t.startsWith("CSP violation") && !problems.includes(t)) problems.push(t);
    if (t.startsWith("toast ")) console.log(`  · ${t.slice(6)}`);
    if (t.startsWith("er-ghost ")) console.log(`ghost row dropped (stale rollup list): ${t.slice(9)}`);
    if (t.startsWith("er-timing ")) { const x = JSON.parse(t.slice(10)); console.log(`timing ${x.venue} ${x.label}: total ${x.total} ms = ready ${x.ready} + sign ${x.sign} + send ${x.send} + confirm ${x.confirm}${x.retried ? " (retried)" : ""}`); }
  });
  return { ctx, page };
}
const mode = (page: Page, m: string) => page.locator(`[data-testid=mode-selector] [data-mode=${m}]`);
async function shots(page: Page, n: string) {
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(1500);
    await page.locator("#ticket").evaluate((el: HTMLElement) => el.scrollIntoView({ block: "start" })).catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${DIR}/regression-private-${n}-${w}.png` });
    console.log(`✓ regression-private-${n}-${w}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(800);
}
async function toastDone(page: Page, label: string, timeout = 240_000) {
  const toast = page.getByRole("status");
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await toast.filter({ hasText: new RegExp(`${esc}: done|Error|failed|expired|rejected|No fresh|already closed`, "i") }).waitFor({ timeout });
  const t: string = await toast.innerText();
  if (!new RegExp(`${esc}: done`).test(t)) throw new Error(`${label}: ${t}`);
  const href = await toast.getByRole("link", { name: "View" }).getAttribute("href").catch(() => null);
  if (href) links.push(`${label}: ${href}`);
  console.log(`✓ ${t.split("\n")[0]}${href ? ` ${href}` : ""}`);
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 3000 }).catch(() => {});
  return t;
}
/** If the ticket offers "Finish private setup" within `wait` ms, clicks it (up to 3 times) until it offers to open. */
async function finishSetup(page: Page, wait: number) {
  const finish = page.getByRole("button", { name: "Finish private setup" });
  let n = 0;
  for (; n < 3 && (await finish.waitFor({ timeout: n ? 8_000 : wait }).then(() => true, () => false)); n++) {
    await finish.click();
    await page.getByRole("button", { name: /^(Open long|Finish private setup)/ }).waitFor({ timeout: 240_000 });
  }
  if (n) console.log(`✓ finished a half-done private setup (${n} click${n > 1 ? "s" : ""})`);
  return n > 0;
}
/** Clicks the ticket's submit button once it reads "Open long"; otherwise fails with what it says instead. */
async function openLong(page: Page) {
  const b = page.locator("#ticket button.w-full.py-3, button:has-text('Open long')").first();
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    const t = (await b.innerText().catch(() => "")).trim();
    if (/^Open long/.test(t) && (await b.isEnabled().catch(() => false))) return b.click();
    await page.waitForTimeout(500);
  }
  throw new Error(`ticket never offered "Open long": "${(await b.innerText().catch(() => "?")).trim()}"`);
}
async function ready(page: Page, url: string) {
  // Wait for the HTML only: the elements below are the real readiness check, and a slow third-party resource
  // (chart, price stream) once held the "load" event past 30 s against production.
  await page.goto(`${APP}${url}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.locator(`[data-symbol="SOL"]:visible`).first().waitFor({ timeout: 45_000 });
  await page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 45_000 });
  await page.waitForTimeout(5000);
  const faucet = page.getByRole("button", { name: "Get 1,000 test mUSDC" });
  const freeText: string = await page.getByText("Free collateral", { exact: true }).first().locator("xpath=..").innerText();
  if ((Number(freeText.replace(/[^0-9.]/g, "")) || 0) < 100 && (await faucet.isEnabled().catch(() => false))) { await faucet.click(); await toastDone(page, "Get test money"); }
}
async function assertOwner(label: string) {
  const tPda = traderPda(key.publicKey);
  let owner = "";
  for (let i = 0; i < 30; i++) {
    owner = (await connection.getAccountInfo(tPda, "confirmed"))?.owner.toBase58() ?? "missing";
    if (owner === PROGRAM_ID.toBase58()) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  const ok = owner === PROGRAM_ID.toBase58();
  console.log(`${label}: trader PDA ${tPda.toBase58()} owner ${owner} (${ok ? "Stalkit program ✓" : "NOT Stalkit program"})`);
  if (!ok) problems.push(`${label}: trader PDA owner ${owner}`);
}

if ((await connection.getBalance(key.publicKey)) < 0.04 * LAMPORTS_PER_SOL) {
  await send("fund v2 burner 0.05 SOL", [fund(key.publicKey, 0.05)], deployer);
}

/** A fresh wallet that is not on the trader's list signs in to the private rollup and opens the trader's profile:
 *  the rollup must return nothing, so the page shows "hidden" and no position row. Signing needs no SOL. */
async function outsiderSeesNothing() {
  const { ctx, page } = await context(Keypair.generate(), "outsider");
  await page.goto(`${APP}/profile/${key.publicKey.toBase58()}?burner=outsider`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("button", { name: "Sign to view" }).click({ timeout: 60_000 });
  const shown = await Promise.race([
    page.getByText("Private positions", { exact: true }).waitFor({ timeout: 60_000 }).then(() => "card"),
    page.getByRole("button", { name: "View again" }).waitFor({ timeout: 60_000 }).then(() => "profile not public"),
  ]);
  if (shown !== "card") { problems.push(`outsider check skipped: ${shown}`); await ctx.close(); return; }
  await page.getByRole("button", { name: "Sign in to the private rollup" }).click({ timeout: 30_000 });
  await page.getByTestId("private-hidden").waitFor({ timeout: 90_000 });
  const rows = await page.locator("tr", { hasText: new RegExp(`(Long|Short) .* ${PRIVATE_SYMBOL}`) }).count();
  if (rows) problems.push(`outsider sees ${rows} private position row(s)`);
  else console.log("✓ outsider signed in to the private rollup and sees only \"Private position — hidden on-chain\"");
  await page.screenshot({ path: `${DIR}/regression-private-outsider-1440.png` });
  await ctx.close();
}

if (STEPS.has("private")) {
  const { ctx, page } = await context();
  await ready(page, `/trade?burner=v2&market=${PRIVATE_SYMBOL}&mode=standard`);
  await page.locator("[data-testid=mode-selector] summary").click().catch(() => {});
  await mode(page, "private").click();
  await page.waitForTimeout(800);
  if ((await mode(page, "private").getAttribute("aria-checked")) !== "true") problems.push("Private not selected");
  // A setup that stopped halfway shows "Finish private setup" on the ticket: finish it, then exit as below.
  if (await finishSetup(page, 15_000)) await shots(page, "0-finished");
  // If a previous interrupted run left the burner in a private session, exit cleanly first
  // (with positions still open the button reads "Close positions to exit": close them first)
  const exitFirst = page.getByRole("button", { name: "Exit & settle to Solana" });
  const leftOpen = page.getByRole("button", { name: "Close positions to exit" });
  await exitFirst.or(leftOpen).first().waitFor({ timeout: 10_000 }).catch(() => {});
  if (await exitFirst.or(leftOpen).first().isVisible().catch(() => false)) {
    const left = await closeAll(page, PRIVATE_SYMBOL);
    if (left) console.log(`✓ closed ${left} position(s) left open by an earlier run`);
    await exitFirst.click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 240_000 });
    await page.waitForTimeout(2000);
  }
  await shots(page, "1-selected");
  await page.getByRole("button", { name: "Start private session" }).click({ timeout: 30_000 });
  await page.getByText(/Free slots/).waitFor({ timeout: 240_000 });
  await page.getByText("MagicBlock · Private").first().waitFor({ timeout: 60_000 });
  // A step can fail on a busy RPC (429); the ticket then offers to finish, which is what a user would do.
  await finishSetup(page, 8_000);
  console.log("✓ private session started");
  await page.waitForTimeout(4000);
  await shots(page, "2-session");
  await page.locator(`[data-symbol="${PRIVATE_SYMBOL}"]:visible`).first().click();
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await openLong(page);
  await toastDone(page, "Open long");
  await page.waitForTimeout(5000);
  await shots(page, "3-open");
  await outsiderSeesNothing();
  const row = page.locator("tr", { hasText: new RegExp(`Long .* ${PRIVATE_SYMBOL}`) }).first();
  await row.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
  await toastDone(page, "Close position");
  await page.waitForTimeout(4000);
  await page.getByRole("button", { name: "Exit & settle to Solana" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 240_000 });
  console.log("✓ exited private session to Solana");
  await shots(page, "4-exited");
  await assertOwner("private exit");
  await ctx.close();
}

if (STEPS.has("rollup")) {
  // Rollup-only market (ROLLUP_SYMBOL, default HYPE): no Standard, Fast session, open, exit blocked, close, exit.
  const sym = process.env.ROLLUP_SYMBOL || "HYPE";
  const { ctx, page } = await context();
  await ready(page, `/trade?burner=v2&market=${sym}&mode=fast`);
  await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 10_000 });
  if ((await mode(page, "standard").getAttribute("aria-disabled")) !== "true") problems.push(`${sym}: Standard is selectable`);
  if ((await mode(page, "fast").getAttribute("aria-checked")) !== "true") await mode(page, "fast").click();
  const leftover = page.locator("tr", { hasText: new RegExp(`(Long|Short) .* ${sym}`) }).first();
  if (!(await page.getByRole("button", { name: "Start Fast session" }).isVisible().catch(() => false))) {
    // A previous interrupted run left a session: close its position, then exit
    if (await leftover.isVisible().catch(() => false)) {
      await leftover.getByRole("button", { name: "Close" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click();
      await toastDone(page, "Close position");
    }
    await page.getByRole("button", { name: "Exit & settle" }).click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Start Fast session" }).waitFor({ timeout: 240_000 });
  }
  const label: string = await page.getByRole("button", { name: /session to trade/ }).first().innerText().catch(() => "");
  if (!/Start a Fast session to trade/.test(label)) problems.push(`${sym}: ticket before a session says "${label}"`);
  await page.getByRole("button", { name: "Start Fast session" }).click({ timeout: 30_000 });
  await page.getByText(/Free slots/).waitFor({ timeout: 240_000 });
  console.log("✓ Fast session started");
  await page.waitForTimeout(4000);
  // REPEAT=n extra open/close rounds first, for latency samples (timings are printed at the end of the step)
  for (let i = 0; i < Number(process.env.REPEAT || 0); i++) {
    await page.getByLabel("Margin", { exact: false }).first().fill("20");
    await openLong(page);
    await toastDone(page, "Open long");
    await page.waitForTimeout(6000); // the row must be the refreshed one, not the optimistic placeholder
    await page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).first().getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 });
    await toastDone(page, "Close position");
    await page.waitForTimeout(3000);
  }
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await openLong(page);
  await toastDone(page, "Open long");
  await page.waitForTimeout(5000);
  const exit = page.getByRole("button", { name: "Exit & settle" });
  if (!(await exit.isDisabled())) problems.push(`${sym}: Exit & settle enabled with an open ${sym} position`);
  console.log(`✓ exit blocked: ${await page.getByTestId("exit-blocked").innerText().catch(() => "(no note)")}`);
  await page.screenshot({ path: `${DIR}/regression-rollup-${sym}-open-1440.png` });
  const row = page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).first();
  await row.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 });
  await toastDone(page, "Close position");
  await page.waitForTimeout(4000);
  await exit.click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Start Fast session" }).waitFor({ timeout: 240_000 });
  console.log("✓ exited Fast session to Solana");
  await assertOwner("fast exit");
  await ctx.close();
}

/** Closes every open position in the table (full close), waiting for each toast. */
async function closeAll(page: Page, sym: string) {
  for (let i = 0; i < 4; i++) {
    const row = page.locator("tr", { hasText: new RegExp(`(Long|Short) .* ${sym}`) }).first();
    if (!(await row.getByRole("button", { name: "Close" }).isVisible({ timeout: 8000 }).catch(() => false))) return i;
    await row.getByRole("button", { name: "Close" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 });
    await toastDone(page, "Close position");
    await page.waitForTimeout(5000);
  }
  return 4;
}
async function openStandard(page: Page, sym: string) {
  // Devnet Pyth sometimes has no fresh update for a few seconds; a user would try again, so the test does too.
  for (let i = 1; ; i++) {
    await page.getByLabel("Margin", { exact: false }).first().fill("20");
    await openLong(page);
    try { await toastDone(page, "Open long"); break; } catch (e) {
      if (i >= 3 || !/No fresh Pyth price/.test(String(e))) throw e;
      console.log(`  (no fresh Pyth price, retry ${i})`);
      await page.getByRole("button", { name: "Dismiss" }).click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(10_000);
    }
  }
  await page.waitForTimeout(5000);
  return page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).first();
}

if (STEPS.has("social")) {
  // Send, backup and rescue with two throwaway wallets, so the v2 burner's account is never handed away.
  const A = Keypair.generate(), B = Keypair.generate();
  await send("fund burners A and B", [fund(A.publicKey, 0.05), fund(B.publicKey, 0.05)], deployer);
  const sym = SYMBOL;
  const a = await context(A, "sendA"), b = await context(B, "sendB");
  await ready(a.page, `/trade?burner=sendA&market=${sym}&mode=standard`);

  // 1. Send to a wallet that is not the backup: timelocked, the receiver must accept.
  let row = await openStandard(a.page, sym);
  await row.getByRole("button", { name: "Send" }).click({ timeout: 60_000 });
  const dlg = a.page.getByRole("dialog");
  await dlg.getByLabel("Recipient wallet").fill(B.publicKey.toBase58());
  const note: string = await dlg.innerText();
  if (!/minute timelock/.test(note)) problems.push(`send to a stranger: no timelock note`);
  await dlg.getByRole("button", { name: "Send position" }).click();
  await toastDone(a.page, "Send position");
  await b.page.goto(`${APP}/trade?burner=sendB&market=${sym}&mode=standard`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const incoming = b.page.getByText("Positions sent to you");
  await incoming.waitFor({ timeout: 60_000 });
  const acceptBtn = b.page.getByRole("button", { name: /^Accept/ }).first();
  const label0: string = (await acceptBtn.innerText()).trim();
  if (!(await acceptBtn.isDisabled()) || !/Accept in/.test(label0)) problems.push(`receiver could accept before the timelock ("${label0}")`);
  console.log(`✓ receiver sees the position, locked: "${label0.replace(/\s+/g, " ")}"`);
  if (process.env.ACCEPT === "1") {
    await b.page.getByRole("button", { name: "Accept", exact: true }).waitFor({ timeout: 15 * 60_000 });
    await b.page.getByRole("button", { name: "Accept", exact: true }).click();
    await toastDone(b.page, "Accept position");
    console.log("✓ receiver accepted after the timelock");
  } else {
    await a.page.waitForTimeout(3000);
    await row.getByRole("button", { name: "Cancel" }).click({ timeout: 60_000 });
    await toastDone(a.page, "Cancel transfer");
    await b.page.reload({ waitUntil: "domcontentloaded" });
    await b.page.waitForTimeout(8000);
    if (await incoming.isVisible().catch(() => false)) problems.push("cancelled send still shows on the receiver");
    console.log("✓ sender cancelled; the receiver no longer sees it");
  }

  // 2. A sets B as backup (first backup applies at once).
  await a.page.goto(`${APP}/security?burner=sendA`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await a.page.getByLabel("Backup wallet address").fill(B.publicKey.toBase58(), { timeout: 45_000 });
  await a.page.getByRole("button", { name: "Set backup" }).click();
  await toastDone(a.page, "Set backup wallet");
  await a.page.getByText(/Protected by/).waitFor({ timeout: 60_000 });
  console.log("✓ backup set");

  // 3. Sending to the backup is instant.
  await a.page.goto(`${APP}/trade?burner=sendA&market=${sym}&mode=standard`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await a.page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 45_000 });
  await a.page.waitForTimeout(4000);
  row = process.env.ACCEPT === "1" ? await openStandard(a.page, sym) : a.page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).first();
  await row.getByRole("button", { name: "Send" }).click({ timeout: 60_000 });
  await dlg.getByRole("button", { name: "Use my backup wallet" }).click();
  if (!/moves instantly/.test(await dlg.innerText())) problems.push("send to backup: not offered as instant");
  await dlg.getByRole("button", { name: "Send position" }).click();
  await toastDone(a.page, "Send position");
  await a.page.screenshot({ path: `${DIR}/regression-social-sent-to-backup-1440.png` });

  // 4. A opens one more; the backup rescues everything (positions and collateral) in one transaction.
  await openStandard(a.page, sym);
  await b.page.goto(`${APP}/security?burner=sendB`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await b.page.getByText("You are the backup for this wallet").waitFor({ timeout: 60_000 });
  await b.page.screenshot({ path: `${DIR}/regression-social-backup-view-1440.png` });
  await b.page.getByRole("button", { name: "Rescue everything to me" }).click();
  await toastDone(b.page, "Rescue everything");

  // 5. B now holds both positions: one sent to the backup, one rescued. Close them.
  await b.page.goto(`${APP}/trade?burner=sendB&market=${sym}&mode=standard`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await b.page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 45_000 });
  await b.page.waitForTimeout(6000);
  const held = await b.page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).count();
  console.log(`backup holds ${held} ${sym} position(s)`);
  if (held < 2) problems.push(`backup holds ${held} positions after send + rescue, expected 2`);
  await b.page.screenshot({ path: `${DIR}/regression-social-backup-holds-1440.png` });
  const closed = await closeAll(b.page, sym);
  console.log(`✓ backup closed ${closed} position(s)`);
  await a.ctx.close(); await b.ctx.close();
}

if (STEPS.has("standard")) {
  const { ctx, page } = await context();
  await ready(page, `/trade?burner=v2&market=${SYMBOL}&mode=standard`);
  await page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 10_000 });
  if ((await mode(page, "standard").getAttribute("aria-checked")) !== "true") problems.push("Standard not selected");
  await page.getByLabel("Margin", { exact: false }).first().fill("20");
  await openLong(page);
  const t = await toastDone(page, "Open long");
  if (!/fresh Pyth price posted/.test(t)) problems.push(`${SYMBOL} open did not post a Pyth update: ${t}`);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${DIR}/regression-standard-${SYMBOL}-open-1440.png` });
  const row = page.locator("tr", { hasText: new RegExp(`Long .* ${SYMBOL}`) }).first();
  // Partial close: half, then the rest
  const before = await row.locator("td").nth(1).innerText();
  await row.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("radio", { name: "50%" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close 50%" }).click({ timeout: 15_000 });
  await toastDone(page, "Close part");
  await page.waitForTimeout(4000);
  const after = await row.locator("td").nth(1).innerText();
  console.log(`partial close: ${before} -> ${after}`);
  if (after === before) problems.push(`${SYMBOL} partial close did not change the size (${after})`);
  await row.getByRole("button", { name: "Close" }).click({ timeout: 60_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 }); // Close opens a 25/50/75/100% dialog
  const c = await toastDone(page, "Close position");
  if (!/fresh Pyth price posted/.test(c)) console.log(`note: close toast: ${c.split("\n")[0]}`);
  await ctx.close();
}

console.log(`tx links:\n${links.join("\n") || "(none)"}`);
console.log(`problems: ${problems.join("; ") || "none"}`);
await browser.close();
if (problems.length) process.exitCode = 1;
