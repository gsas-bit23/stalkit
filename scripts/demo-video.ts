/** Demo walkthrough of Stalkit's main features on the live site, as a WebM video with captions.
 *  One browser page plays four throwaway devnet wallets (A trader, B backup, C private trader, O outsider) via `?burner=`.
 *  Frames come from the Chrome screencast and go to Playwright's bundled ffmpeg (VP9). While a transaction
 *  confirms or a page loads, recording pauses, so the video shows actions, not waiting.
 *  Scenes: landing → A opens a SOL long → A sets B as backup → B rescues A's position → C trades in
 *  MagicBlock · Private → O signs in to the private rollup and sees only "hidden" → end card.
 *  Afterwards (not recorded) C closes and exits, B closes, so nothing is left open.
 *  APP_URL=https://stalkit.vercel.app FFMPEG=…/ms-playwright/ffmpeg-1013/ffmpeg-win64.exe \
 *    PLAYWRIGHT_FROM=… CHROMIUM=… npx tsx scripts/demo-video.ts   (OUT, default ../solperp-notes/v2/demo/stalkit-demo.webm) */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { Keypair } from "@solana/web3.js";
import { deployer, fund, send } from "./lib";

const APP = process.env.APP_URL || "https://stalkit.vercel.app";
const OUT = process.env.OUT || "../solperp-notes/v2/demo/stalkit-demo.webm";
const FFMPEG = process.env.FFMPEG!;
const W = 1440, H = 900, FPS = 15;
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${process.cwd()}/node_modules/`)("playwright");
type Page = any;

const problems: string[] = [];
setTimeout(() => { console.log(`TIMEOUT; problems: ${problems.join(" | ")}`); process.exit(2); }, 30 * 60_000).unref();
const A = Keypair.generate(), B = Keypair.generate(), C = Keypair.generate(), O = Keypair.generate();
await send("fund demo wallets A, B and C", [fund(A.publicKey, 0.05), fund(B.publicKey, 0.05), fund(C.publicKey, 0.1)], deployer);

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: "light" });
// tsx wraps named functions in __name(); functions sent to the page need it defined there.
await ctx.addInitScript({ content: "globalThis.__name = (f) => f;" });
await ctx.addInitScript((keys: [string, number[]][]) => { for (const [n, k] of keys) localStorage.setItem(`burner:${n}`, JSON.stringify(k)); },
  [["demoA", [...A.secretKey]], ["demoB", [...B.secretKey]], ["demoC", [...C.secretKey]], ["demoO", [...O.secretKey]]]);
// Caption bar and pointer, drawn with CSSOM (allowed by the site's CSP), restored after every navigation.
await ctx.addInitScript(() => {
  const draw = () => {
    if (!document.body) return requestAnimationFrame(draw);
    let c = document.getElementById("demo-cap");
    if (!c) {
      c = document.createElement("div"); c.id = "demo-cap";
      Object.assign(c.style, { position: "fixed", left: "50%", bottom: "28px", transform: "translateX(-50%)", zIndex: "2147483647",
        maxWidth: "1100px", padding: "14px 26px", borderRadius: "18px", background: "rgba(25,20,58,.92)", color: "#fff",
        font: "600 22px/1.35 system-ui, sans-serif", textAlign: "center", boxShadow: "0 10px 30px rgba(0,0,0,.25)", pointerEvents: "none" });
      document.body.appendChild(c);
      const p = document.createElement("div"); p.id = "demo-ptr";
      Object.assign(p.style, { position: "fixed", left: "-50px", top: "-50px", width: "26px", height: "26px", marginLeft: "-13px", marginTop: "-13px",
        borderRadius: "50%", background: "rgba(124,92,255,.35)", border: "3px solid #7C5CFF", zIndex: "2147483647", pointerEvents: "none",
        transition: "left .45s ease, top .45s ease, transform .15s" });
      document.body.appendChild(p);
      const at = sessionStorage.getItem("demo:ptr"); if (at) { const [x, y] = JSON.parse(at); p.style.left = `${x}px`; p.style.top = `${y}px`; }
    }
    const t = sessionStorage.getItem("demo:cap") || "";
    c.textContent = t; c.style.display = t ? "block" : "none";
  };
  (window as any).__demoDraw = draw;
  document.addEventListener("DOMContentLoaded", draw);
});
const page: Page = await ctx.newPage();
page.on("pageerror", (e: Error) => problems.push(e.message));

// ---------------------------------------------------------------- recorder
mkdirSync(dirname(OUT), { recursive: true });
// This ffmpeg build reads neither pipes nor numbered files, so frames are appended to one MJPEG file, encoded at the end.
const FRAMES = join(tmpdir(), `stalkit-demo-${process.pid}.mjpeg`);
const framesFd = openSync(FRAMES, "w");
const cdp = await ctx.newCDPSession(page);
let latest: Buffer | null = null, rec = false, frames = 0;
cdp.on("Page.screencastFrame", async (f: { data: string; sessionId: number }) => {
  latest = Buffer.from(f.data, "base64");
  await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: W, maxHeight: H });
const tick = setInterval(() => { if (rec && latest) { writeSync(framesFd, latest); frames++; } }, 1000 / FPS);
const hold = (s: number) => page.waitForTimeout(s * 1000);

async function cap(text: string) {
  await page.evaluate((t: string) => { sessionStorage.setItem("demo:cap", t); (window as any).__demoDraw?.(); }, text).catch(() => {});
}
/** Moves the pointer onto the element, pulses it, then clicks. */
async function click(loc: any) {
  await loc.scrollIntoViewIfNeeded({ timeout: 60_000 });
  const b = await loc.boundingBox();
  if (b) {
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.evaluate(([x, y]: number[]) => { const p = document.getElementById("demo-ptr"); sessionStorage.setItem("demo:ptr", JSON.stringify([x, y]));
      if (p) { p.style.left = `${x}px`; p.style.top = `${y}px`; } }, [x, y]);
    await page.waitForTimeout(550);
    await page.evaluate(() => { const p = document.getElementById("demo-ptr"); if (p) { p.style.transform = "scale(.7)"; setTimeout(() => (p.style.transform = ""), 160); } });
  }
  await loc.click({ timeout: 60_000 });
}
async function type(loc: any, text: string) {
  await click(loc);
  await loc.fill("");
  await loc.pressSequentially(text, { delay: text.length > 20 ? 12 : 60 });
}
/** Pauses the recording while `label` runs, resumes when its toast says done (fails on an error toast). */
async function waitDone(label: string, timeout = 240_000) {
  rec = false;
  const toast = page.getByRole("status");
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await toast.filter({ hasText: new RegExp(`${esc}: done|Error|failed|expired|rejected|No fresh`, "i") }).waitFor({ timeout });
  const t: string = await toast.innerText();
  if (!new RegExp(`${esc}: done`).test(t)) throw new Error(`${label}: ${t}`);
  console.log(`✓ ${t.split("\n")[0]}`);
  rec = true;
}
/** Navigates with the recording paused until `ready` is visible. */
async function go(url: string, ready: () => Promise<unknown>, caption = "") {
  rec = false;
  await page.goto(`${APP}${url}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await cap(caption);
  await ready();
  await page.waitForTimeout(1500);
  rec = true;
}
const collateralShown = () => page.getByText("Free collateral", { exact: true }).first().waitFor({ timeout: 60_000 });
async function faucet(who: string) {
  await go(`/trade?burner=${who}&market=SOL&mode=standard`, collateralShown);
  rec = false;
  await page.waitForTimeout(4000);
  await page.getByRole("button", { name: "Get 1,000 test mUSDC" }).click({ timeout: 30_000 });
  await waitDone("Get test money");
  rec = false;
}
async function openLong(margin: string) {
  await type(page.getByLabel("Margin", { exact: false }).first(), margin);
  const btn = page.locator("#ticket button.w-full.py-3, button:has-text('Open long')").first();
  for (let i = 0; i < 240 && !/^Open long/.test((await btn.innerText().catch(() => "")).trim()); i++) await page.waitForTimeout(500);
  await click(btn);
}
const row = (sym = "SOL") => page.locator("tr", { hasText: new RegExp(`Long .* ${sym}`) }).first();

try {
  await faucet("demoA");
  await faucet("demoC");

  // 1. Landing
  await go("/", () => page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 }),
    "Stalkit: perpetual futures on Solana where you choose who's watching.");
  await hold(3.5);
  await page.mouse.wheel(0, 700); await hold(2.5);
  await page.mouse.wheel(0, 700); await hold(2.5);

  // 2. A opens a SOL long
  await go("/trade?burner=demoA&market=SOL&mode=standard", collateralShown, "Wallet A trades a SOL perp on devnet, priced live by Pyth.");
  await hold(2.5);
  await openLong("50");
  try { await waitDone("Open long"); } catch (e) {
    if (!/No fresh Pyth price/.test(String(e))) throw e;
    rec = false; await page.getByRole("button", { name: "Dismiss" }).click().catch(() => {}); await page.waitForTimeout(10_000);
    await page.getByRole("button", { name: /^Open long/ }).first().click(); await waitDone("Open long");
  }
  await row().scrollIntoViewIfNeeded(); await cap("The position is open: 5x long SOL.");
  await hold(3);

  // 3. A sets B as backup
  await go("/security?burner=demoA", () => page.getByLabel("Backup wallet address").waitFor({ timeout: 60_000 }),
    "Add a backup wallet. If your key is ever stolen, the backup can rescue everything.");
  await hold(2);
  await type(page.getByLabel("Backup wallet address"), B.publicKey.toBase58());
  await click(page.getByRole("button", { name: "Set backup" }));
  await waitDone("Set backup wallet");
  await page.getByText(/Protected by/).first().scrollIntoViewIfNeeded().catch(() => {});
  await hold(3);

  // 4. B rescues
  await go("/security?burner=demoB", () => page.getByText("You are the backup for this wallet").waitFor({ timeout: 60_000 }),
    "Key stolen? Wallet B, the backup, rescues every position and all collateral in one transaction.");
  await page.getByRole("button", { name: "Rescue everything to me" }).scrollIntoViewIfNeeded();
  await hold(3);
  await click(page.getByRole("button", { name: "Rescue everything to me" }));
  await waitDone("Rescue everything");
  await hold(2);
  await go("/trade?burner=demoB&market=SOL&mode=standard", async () => { await collateralShown(); await row().waitFor({ timeout: 60_000 }); },
    "The position is now safe in the backup wallet. The thief gets nothing.");
  await row().scrollIntoViewIfNeeded();
  await hold(3.5);

  // 5. Wallet C trades privately (the faucet has a cooldown, so C was funded at the start, off camera)
  await go("/trade?burner=demoC&market=SOL&mode=standard", collateralShown,
    "MagicBlock · Private: positions run inside a TEE rollup, hidden from everyone but the people you choose.");
  await page.locator("[data-testid=mode-selector] summary").click().catch(() => {});
  await click(page.locator("[data-testid=mode-selector] [data-mode=private]"));
  await hold(2.5);
  await click(page.getByRole("button", { name: "Start private session" }));
  rec = false;
  await page.getByText(/Free slots/).waitFor({ timeout: 240_000 });
  const finish = page.getByRole("button", { name: "Finish private setup" });
  for (let i = 0; i < 3 && (await finish.waitFor({ timeout: 8000 }).then(() => true, () => false)); i++) {
    await finish.click(); await page.getByRole("button", { name: /^(Open long|Finish private setup)/ }).waitFor({ timeout: 240_000 });
  }
  await page.waitForTimeout(4000);
  rec = true;
  await cap("Private session on. Trades confirm in about 130–250 ms.");
  await hold(2);
  await openLong("50");
  await waitDone("Open long");
  await row().scrollIntoViewIfNeeded().catch(() => {});
  await hold(3.5);

  // 6. Outsider
  await go(`/profile/${C.publicKey.toBase58()}?burner=demoO`, () => page.getByRole("button", { name: "Sign to view" }).waitFor({ timeout: 60_000 }),
    "Anyone else, even signed in to the private rollup, sees only this.");
  await hold(1.5);
  await click(page.getByRole("button", { name: "Sign to view" }));
  rec = false;
  await page.getByRole("button", { name: "Sign in to the private rollup" }).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  rec = true;
  await click(page.getByRole("button", { name: "Sign in to the private rollup" }));
  rec = false;
  await page.getByTestId("private-hidden").waitFor({ timeout: 90_000 });
  await page.getByTestId("private-hidden").scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  rec = true;
  await hold(4);

  // 7. End card
  await go("/", () => page.getByRole("heading", { level: 1 }).first().waitFor({ timeout: 60_000 }),
    "stalkit.vercel.app · Send positions · Backup rescue · Private trading · Devnet");
  await hold(4);
} catch (e) {
  problems.push(String(e)); console.log(`FAILED: ${e}`);
  await page.screenshot({ path: OUT.replace(/\.webm$/, "-failed.png") }).catch(() => {});
} finally {
  rec = false;
  clearInterval(tick);
  closeSync(framesFd);
  if (frames) {
    const ff = spawn(FFMPEG, ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", `${FPS}`, "-i", FRAMES,
      "-vf", `scale=${W}:${H}`, "-c:v", "libvpx-vp9", "-b:v", "2500k", "-deadline", "good", "-cpu-used", "4", "-pix_fmt", "yuv420p", OUT]);
    ff.stderr.on("data", (d: Buffer) => process.stderr.write(d));
    const code = await new Promise((r) => ff.on("close", r));
    if (code !== 0) problems.push(`ffmpeg exited ${code}`);
  }
  rmSync(FRAMES, { force: true });
  console.log(`video: ${OUT} (${frames} frames, ${(frames / FPS).toFixed(1)} s)`);
}

// ---------------------------------------------------------------- cleanup (not recorded)
try {
  await cap("");
  await page.goto(`${APP}/trade?burner=demoC&market=SOL&mode=private`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await collateralShown(); await page.waitForTimeout(6000);
  for (let i = 0; i < 3 && (await row().getByRole("button", { name: "Close" }).isVisible({ timeout: 8000 }).catch(() => false)); i++) {
    await row().getByRole("button", { name: "Close" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 });
    await waitDone("Close position"); rec = false; await page.waitForTimeout(4000);
  }
  const exit = page.getByRole("button", { name: "Exit & settle to Solana" });
  if (await exit.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await exit.click();
    await page.getByRole("button", { name: "Start private session" }).waitFor({ timeout: 240_000 });
    console.log("✓ cleanup: C exited the private session");
  }
  await page.goto(`${APP}/trade?burner=demoB&market=SOL&mode=standard`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await collateralShown(); await page.waitForTimeout(6000);
  for (let i = 0; i < 3 && (await row().getByRole("button", { name: "Close" }).isVisible({ timeout: 8000 }).catch(() => false)); i++) {
    await row().getByRole("button", { name: "Close" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close position" }).click({ timeout: 15_000 });
    await waitDone("Close position"); rec = false; await page.waitForTimeout(4000);
  }
  console.log("✓ cleanup: B closed its positions");
} catch (e) {
  problems.push(`cleanup: ${e}`);
}
await browser.close();
console.log(`problems: ${problems.length ? problems.join(" | ") : "none"}`);
