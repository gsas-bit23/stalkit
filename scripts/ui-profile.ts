/** Opens a profile through the real UI with a burner wallet, checks both networks are labelled, and screenshots it.
 *  Also fails if the browser ever contacts Helius or receives the API key.
 *  APP_URL=https://... SHOT=file.png pnpm tsx scripts/ui-profile.ts <wallet> */
import { createRequire } from "node:module";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3100", SHOT = process.env.SHOT || "../solperp-notes/shots/ui-profile.png";
const wallet = process.argv[2], key = process.env.HELIUS_API_KEY;
if (!wallet || !key) throw new Error("Pass a wallet, and set HELIUS_API_KEY so leaks can be detected");

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1360, height: 1400 } })).newPage();
const problems: string[] = [], pending: Promise<void>[] = [];
let bytes = 0;
page.on("pageerror", (e: Error) => problems.push(e.message));
page.on("response", (r: { url(): string; status(): number; text(): Promise<string> }) => {
  const url = new URL(r.url());
  if (/helius/.test(url.host)) problems.push(`browser contacted ${url.host}`);
  if (r.status() >= 400) problems.push(`${r.status()} ${url.host}${url.pathname}`);
  pending.push(r.text().then((t) => { bytes += t.length; if (t.includes(key) || r.url().includes(key)) problems.push(`KEY LEAK in ${url.pathname}`); }, () => {}));
});

await page.goto(`${APP}/trade?burner=viewer`);
await page.locator(`[data-symbol="SOL"]:visible`).locator("img").waitFor({ timeout: 30_000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: SHOT.replace(".png", "-trade.png") });
await page.goto(`${APP}/profile/${wallet}`);
await page.getByRole("button", { name: "Sign to view" }).click({ timeout: 30_000 });
for (const title of ["Portfolio", "Open positions", "Stalkit trades", "Wallet history"]) {
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await card.waitFor({ timeout: 30_000 });
  console.log(`${title}: ${await card.getByText(/^(mainnet data|devnet trading)$/).innerText()}`);
}
await page.waitForTimeout(3000);
await page.screenshot({ path: SHOT, fullPage: true });
await Promise.all(pending);
console.log(`screenshots saved, ${(bytes / 1e6).toFixed(1)} MB of responses checked\nproblems: ${problems.join("; ") || "none"}`);
await browser.close();
