/** Polish-B proof: mobile/desktop shots of /trade + /security nav, sticky header height, tap targets, console noise.
 *  Usage: BASE=http://localhost:3094 npx tsx scripts/ui-polish-b.ts  (read-only; no wallet, no transactions) */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";

const { chromium } = createRequire("/workspace/node_modules/")("playwright");
const BASE = process.env.BASE ?? "http://localhost:3094";
const OUT = process.env.OUT ?? "/workspace/solperp-notes/v2/shots";
const LOG = process.env.LOG ?? "/workspace/solperp-notes/v2/logs/polish-b-qa.json";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const report: Record<string, unknown> = {};

async function page(w: number, h: number) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 768, isMobile: w < 768 });
  const p = await ctx.newPage();
  const noise: string[] = [];
  p.on("console", (m: { type: () => string; text: () => string }) => { if (m.type() === "error") noise.push(`console: ${m.text().slice(0, 160)}`); });
  p.on("pageerror", (e: Error) => noise.push(`pageerror: ${e.message.slice(0, 160)}`));
  p.on("requestfailed", (r: { url: () => string; failure: () => { errorText: string } | null }) => noise.push(`requestfailed: ${r.url().slice(0, 100)} ${r.failure()?.errorText}`));
  return { ctx, p, noise };
}

const smallTargets = (sel: string) => `(() => [...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => {
  const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && r.height < 43.5;
}).map((e) => ({ tag: e.tagName, text: (e.textContent || e.getAttribute("aria-label") || e.getAttribute("href") || e.outerHTML.slice(0, 80)).trim().slice(0, 60), h: Math.round(e.getBoundingClientRect().height) })))()`;
const TAP = "main button, main a, main input, main summary, main [role=tab], main [role=radio], header a, header button, footer a";

for (const [w, h] of [[390, 844], [1440, 900]] as const) {
  const { ctx, p, noise } = await page(w, h);
  await p.goto(`${BASE}/trade`, { waitUntil: "networkidle", timeout: 90_000 }).catch(() => {});
  await p.waitForTimeout(2500);
  const headerFull = await p.evaluate(() => Math.round(document.querySelector("header[data-app-nav]")!.getBoundingClientRect().height));
  await p.screenshot({ path: `${OUT}/polish-b-trade-top-${w}.png` });
  const small = await p.evaluate(smallTargets(TAP));
  const slider = await p.evaluate(() => { const r = document.querySelector("input[type=range]")?.getBoundingClientRect(); return r ? Math.round(r.height) : null; });
  // Pick a market from the table and check the price card is brought into view.
  let pickedVisible: unknown = null;
  if (w < 640) {
    const target = p.locator('li[data-symbol][data-status="live"][data-selected="false"]').nth(2);
    report[`picked-${w}`] = await target.getAttribute("data-symbol").catch(() => null);
    await target.click({ position: { x: 30, y: 20 } }).catch(() => {});
    await p.waitForTimeout(1200);
    pickedVisible = await p.evaluate(() => {
      const r = document.getElementById("market-price")!.getBoundingClientRect();
      return { top: Math.round(r.top), inView: r.top >= 0 && r.top < innerHeight * 0.6, title: document.querySelector("#market-price h1")?.textContent };
    });
    await p.screenshot({ path: `${OUT}/polish-b-trade-picked-${w}.png` });
  }
  await p.evaluate(() => window.scrollTo(0, 900));
  await p.waitForTimeout(800);
  const stuck = await p.evaluate(() => {
    const hd = document.querySelector("header[data-app-nav]")!.getBoundingClientRect();
    const th = document.querySelector("table thead th")?.getBoundingClientRect();
    return { visible: Math.round(hd.bottom), navVar: getComputedStyle(document.documentElement).getPropertyValue("--app-nav-h").trim() };
  });
  await p.screenshot({ path: `${OUT}/polish-b-trade-sticky-${w}.png` });
  // Markets table sticky header vs header bottom (desktop table only renders >= 640).
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.evaluate(() => { const t = document.querySelector("table"); if (t) window.scrollTo(0, t.getBoundingClientRect().top + scrollY + 200); });
  await p.waitForTimeout(600);
  const tableHead = await p.evaluate(() => {
    const th = document.querySelector("table thead th")?.getBoundingClientRect(), hd = document.querySelector("header[data-app-nav]")!.getBoundingClientRect();
    return th && th.height ? { thTop: Math.round(th.top), headerBottom: Math.round(hd.bottom) } : null;
  });
  if (tableHead && w >= 640) await p.screenshot({ path: `${OUT}/polish-b-trade-tablehead-${w}.png` });

  // /security: mobile nav keeps the active tab in view.
  await p.goto(`${BASE}/security`, { waitUntil: "networkidle", timeout: 90_000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const nav = await p.evaluate(() => {
    const n = document.querySelector('nav[aria-label="Primary"]')!, a = n.querySelector('[aria-current="page"]')!.getBoundingClientRect(), nr = n.getBoundingClientRect();
    return { activeInView: a.left >= nr.left - 1 && a.right <= nr.right + 1, fadeL: n.hasAttribute("data-fade-left"), fadeR: n.hasAttribute("data-fade-right") };
  });
  await p.screenshot({ path: `${OUT}/polish-b-security-nav-${w}.png` });
  const footer = await p.evaluate(() => Math.round(document.querySelector("footer a")!.getBoundingClientRect().height));
  // Leave the app (client nav to landing) — probes should be aborted cleanly.
  await p.goto(`${BASE}/`, { waitUntil: "domcontentloaded" }).catch(() => {});
  await p.waitForTimeout(1500);
  report[w] = { headerFull, stuck, tableHead, slider, small, pickedVisible, nav, footer, noise };
  await ctx.close();
}
await browser.close();
writeFileSync(LOG, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
