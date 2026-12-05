/** Drives the real UI with burner wallets and saves screenshots. Fees come from the deployer key.
 *  RPC_URL=... APP_URL=... SHOTS=dir pnpm tsx scripts/ui-flow.ts */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { Keypair } from "@solana/web3.js";
import { deployer, fund, send } from "./lib";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const APP = process.env.APP_URL || "http://localhost:3100", OUT = process.env.SHOTS || "../solperp-notes/shots";
mkdirSync(OUT, { recursive: true });

const keys = { owner: Keypair.generate(), backup: Keypair.generate(), visitor: Keypair.generate() };
writeFileSync(`${OUT}/personas.json`, JSON.stringify(Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, v.publicKey.toBase58()])), null, 1));
await send("fund burners", Object.values(keys).map((k) => fund(k.publicKey, 0.05)), deployer);

const browser = await chromium.launch();
const errors: string[] = [];
async function open(who: keyof typeof keys) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.addInitScript(([w, k]: [string, string]) => localStorage.setItem(`burner:${w}`, k), [who, JSON.stringify([...keys[who].secretKey])]);
  const page = await ctx.newPage();
  page.on("pageerror", (e: Error) => errors.push(`${who}: ${e.message}`));
  await page.goto(`${APP}/trade?burner=${who}`);
  await page.getByText(keys[who].publicKey.toBase58().slice(0, 4)).first().waitFor({ timeout: 30_000 });
  const click = (name: string | RegExp) => page.getByRole("button", { name }).first().click({ timeout: 30_000 });
  return {
    page, click,
    go: (label: string) => page.locator("nav").getByText(label, { exact: false }).first().click(),
    done: (label: string) => page.getByRole("status").getByText(`${label}: done`).waitFor({ timeout: 60_000 }),
    shot: async (name: string) => { await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name); },
  };
}

const A = keys.owner.publicKey.toBase58(), B = keys.backup.publicKey.toBase58(), V = keys.visitor.publicKey.toBase58();

const o = await open("owner");
await o.click("Get 1,000 test mUSDC"); await o.done("Get test money");
await o.click("Open long"); await o.done("Open long");
await o.page.getByText("Liquidation", { exact: true }).first().waitFor();
await o.shot("02-trade-position-open");

await o.go("Security");
await o.page.getByLabel("Backup wallet address").fill(B);
await o.click("Set backup"); await o.done("Set backup wallet");
await o.go("Profile"); await o.click("Sign in with wallet");
await o.page.getByLabel("Name").fill("UI test trader");
await o.page.getByText("My followers").click();
await o.click("Save profile"); await o.page.getByText("Profile saved").waitFor();
await o.shot("03-own-profile");

const v = await open("visitor");
await v.page.goto(`${APP}/profile/${A}`);
await v.page.getByRole("button", { name: "Sign to view" }).waitFor();
await v.shot("04-profile-gate");
await v.click("Sign to view"); await v.page.getByText("Only this wallet's followers").waitFor();
await v.shot("05-profile-blocked");
await v.click("Follow"); await v.page.getByRole("button", { name: "Unfollow" }).waitFor();
await v.click("View again"); await v.page.getByText("Open positions").waitFor({ timeout: 30_000 });
await v.shot("06-profile-allowed");
await v.page.goto(`${APP}/messages?with=${A}`); await v.click("Sign in with wallet");
await v.page.getByLabel("Message", { exact: true }).fill("Hi, nice long on SOL. Want to send it to me?");
await v.click("Sign and send"); await v.page.locator("p", { hasText: "nice long on SOL" }).first().waitFor();
await v.shot("07-messages");

await o.go("Notifications"); await o.page.getByText("just viewed your profile").waitFor({ timeout: 20_000 });
await o.shot("08-notifications");

// The attack: someone with the owner's key tries to send the position to the visitor wallet.
await o.go("Trade"); await o.click(/^Send$/);
await o.page.getByLabel("Recipient wallet").fill(V);
await o.shot("09-send-position");
await o.click("Send position"); await o.done("Send position");

const b = await open("backup");
await b.page.getByText("Funds are being moved out").waitFor({ timeout: 30_000 });
await b.page.getByText("Funds are being moved out").click();
await b.page.getByRole("button", { name: "Cancel it" }).waitFor();
await b.shot("10-rescue-countdown");
await b.click("Cancel it"); await b.done("Cancel transfer");
await b.page.getByText("is safe").waitFor();
await b.shot("11-transfer-cancelled");
await b.click("Rescue everything to me"); await b.done("Rescue everything");
await b.go("Trade"); await b.page.locator("table").getByText("Long").waitFor({ timeout: 30_000 });
await b.shot("12-rescued-to-backup");

await browser.close();
console.log(errors.length ? `PAGE ERRORS:\n${errors.join("\n")}` : "no page errors");
