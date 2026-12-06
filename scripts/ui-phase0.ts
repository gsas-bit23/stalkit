/** Phase 0 screenshots against the local production build, desktop 1440×900 and mobile 390×844, with a devnet
 *  burner wallet (the v2 test trader, loaded into localStorage like ui-flow.ts; never printed).
 *  APP_URL=http://localhost:3077 pnpm tsx scripts/ui-phase0.ts */
import { createRequire } from "node:module";
import { loadKey } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3077", DIR = "/workspace/solperp-notes/v2/shots";
const key = loadKey("/workspace/solperp-notes/secrets/v2-hermes-trader.json"), me = key.publicKey.toBase58();
const sizes = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } } as const;
const browser = await chromium.launch();
const problems: string[] = [];
for (const [name, viewport] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: name === "mobile" ? 2 : 1 });
  await ctx.addInitScript(([k]: [string]) => localStorage.setItem("burner:v2", k), [JSON.stringify([...key.secretKey])]);
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => problems.push(`${name}: ${e.message}`));
  const shot = async (n: string) => { await page.waitForTimeout(2500); await page.screenshot({ path: `${DIR}/phase0-${n}-${name}.png`, fullPage: true }); console.log(`✓ phase0-${n}-${name}.png`); };

  await page.goto(`${APP}/`); await page.waitForLoadState("networkidle").catch(() => {}); await shot("landing");
  await page.goto(`${APP}/trade?burner=v2`);
  for (const s of ["BTC", "ETH"]) {
    const img = page.getByRole("tab", { name: new RegExp(`^${s}\\b`) }).locator("img");
    await img.waitFor({ timeout: 30_000 });
    const ok = await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
    console.log(`${name} ${s} icon loaded: ${ok}`);
    if (!ok) problems.push(`${name}: ${s} icon blank`);
  }
  await shot("trade");
  await page.goto(`${APP}/private`); await shot("private");
  await page.goto(`${APP}/profile`); await shot("profile");
  await page.goto(`${APP}/profile/${me}`);
  await page.getByRole("button", { name: "Sign to view" }).click({ timeout: 30_000 });
  const feed = page.locator("section").filter({ has: page.getByRole("heading", { name: "Stalkit trades", exact: true }) });
  await feed.locator("li").first().waitFor({ timeout: 45_000 });
  console.log(`${name} Stalkit trades items: ${await feed.locator("li").count()}`);
  await shot("profile-trades");
  await page.goto(`${APP}/security`); await shot("security");
  await ctx.close();
}
console.log(`problems: ${problems.join("; ") || "none"}`);
await browser.close();
