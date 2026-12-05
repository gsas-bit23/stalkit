/** Drives the Private page with two burner wallets: add, send privately, move to trading. Run scripts/shielded-e2e.ts first.
 *  APP_URL=https://... SHOT=file.png pnpm tsx scripts/ui-private.ts */
import { createRequire } from "node:module";
import { loadKey } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3100", SHOT = process.env.SHOT || "../solperp-notes/shots/ui-private.png";
const browser = await chromium.launch(), problems: string[] = [];

async function open(who: "main" | "friend") {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  await ctx.addInitScript(([w, k]: [string, string]) => localStorage.setItem(`burner:${w}`, k), [who, JSON.stringify([...loadKey(`../solperp-notes/secrets/ring-${who}.json`).secretKey])]);
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => problems.push(`${who}: ${e.message}`));
  await page.goto(`${APP}/private?burner=${who}`);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 30_000 });
  await click("Unlock private balance");
  await page.getByText("Your private address").waitFor({ timeout: 60_000 });
  return {
    page, click,
    address: () => page.getByRole("button", { name: /^Copy/ }).getAttribute("title"),
    balance: async () => Number((await page.locator("p.text-4xl").innerText()).replace(/[^\d.]/g, "")),
    done: async (label: string) => {
      const toast = page.getByRole("status");
      await toast.filter({ hasText: `${label}: done` }).waitFor({ timeout: 90_000 }).catch(async () => { throw new Error(`${label}: ${await toast.innerText().catch(() => "no message")}`); });
      console.log(`✓ ${who}: ${label}`, await toast.getByRole("link", { name: "View" }).getAttribute("href"));
    },
  };
}

const m = await open("main"), f = await open("friend");
console.log(`${APP}  private balances: main ${await m.balance()}, friend ${await f.balance()}`);
await m.page.getByLabel("Amount to add").fill("10");
await m.click("Add"); await m.done("Add to private balance");
await m.page.waitForTimeout(6000);
await m.page.getByLabel("Private address").fill(await f.address());
await m.page.getByLabel("Amount to send").fill("12");
await m.click("Send"); await m.done("Send privately");
await m.page.screenshot({ path: SHOT });
await f.page.waitForTimeout(12_000);
await f.page.getByLabel("Amount to move").fill("7");
await f.click("To trading account"); await f.done("Add to trading account");
console.log(`private balances: main ${await m.balance()}, friend ${await f.balance()}\nscreenshot ${SHOT}\npage errors: ${problems.join("; ") || "none"}`);
await browser.close();
