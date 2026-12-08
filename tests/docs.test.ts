import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { allAnchors, DOC_FACTS, DOCS, GLOSSARY, LIVE_MARKET_COUNT, searchDocs } from "../lib/docs-content";
import { PROGRAM_ADDRESS, REPO_URL } from "../lib/config";
import { ADMIN_DELAY as perpAdminDelay, BORROW_PER_HOUR, BORROW_START } from "../lib/perp";
import markets from "../lib/markets.json";
import idl from "../lib/idl/solperp.json";

const ROOT = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");
const constOf = (src: string, name: string) => {
  const m = src.match(new RegExp(`pub const ${name}: [a-z0-9]+ = ([0-9_ *]+);`));
  if (!m) throw new Error(`${name} not found`);
  return m[1].split("*").map((x) => Number(x.replace(/_/g, "").trim())).reduce((a, b) => a * b, 1);
};
const allText = JSON.stringify(DOCS);

describe("/docs content", () => {
  it("has every required section, each with an id, title, summary and content", () => {
    for (const id of ["what-is-stalkit", "getting-started", "modes", "markets", "prices", "trading", "sessions", "social", "security", "roadmap", "faq", "troubleshooting", "glossary", "links"]) {
      expect(DOCS.map((s) => s.id), id).toContain(id);
    }
    for (const s of DOCS) {
      expect(s.id).toMatch(/^[a-z0-9-]+$/);
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.summary.length).toBeGreaterThan(0);
      expect(s.blocks.length, s.id).toBeGreaterThan(0);
    }
  });

  it("uses unique anchors (sections, subheadings, glossary terms)", () => {
    const ids = allAnchors();
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("only links to anchors and glossary terms that exist", () => {
    const ids = new Set(allAnchors());
    for (const m of allText.matchAll(/\]\(#([a-z0-9-]+)\)/g)) expect(ids.has(m[1]), `#${m[1]}`).toBe(true);
    const terms = new Set(GLOSSARY.map((t) => t.id));
    for (const m of allText.matchAll(/\[\[([a-z0-9-]+)/g)) expect(terms.has(m[1]), `[[${m[1]}]]`).toBe(true);
  });

  it("defines the required glossary terms", () => {
    for (const id of ["perp", "leverage", "liquidation", "pnl", "funding", "ephemeral-rollup", "tee", "oracle", "margin", "mark-price", "slippage"]) {
      expect(GLOSSARY.map((t) => t.id)).toContain(id);
    }
  });

  it("matches the program id and repo in lib/config.ts and the IDL", () => {
    expect(DOC_FACTS.programId).toBe(PROGRAM_ADDRESS);
    expect(idl.address).toBe(PROGRAM_ADDRESS);
    expect(read("programs/solperp/src/lib.rs")).toContain(`declare_id!("${PROGRAM_ADDRESS}")`);
    expect(allText).toContain(`https://explorer.solana.com/address/${PROGRAM_ADDRESS}?cluster=devnet`);
    expect(allText).toContain(REPO_URL);
  });

  it("quotes the same numbers as the program", () => {
    const lib = read("programs/solperp/src/lib.rs"), oracle = read("programs/solperp/src/oracle.rs");
    expect(constOf(oracle, "PYTH_MAX_AGE")).toBe(DOC_FACTS.pythMaxAge);
    expect(constOf(oracle, "LAZER_MAX_AGE")).toBe(DOC_FACTS.lazerMaxAge);
    expect(constOf(oracle, "MAX_CONF_BPS") / 100).toBe(DOC_FACTS.maxConfPct);
    expect(constOf(lib, "LIQ_FEE_BPS") / 100).toBe(DOC_FACTS.liqFeePct);
    expect(constOf(lib, "BORROW_PER_HOUR") / 1e6).toBe(DOC_FACTS.borrowPctPerHour);
    expect(constOf(lib, "BORROW_PER_HOUR") / 1e8).toBe(BORROW_PER_HOUR);
    expect(constOf(lib, "BORROW_START")).toBe(BORROW_START);
    expect(constOf(lib, "MIN_MARGIN") / 1e6).toBe(DOC_FACTS.minMargin);
    expect(constOf(lib, "FAUCET_AMOUNT") / 1e6).toBe(DOC_FACTS.faucetAmount);
    expect(constOf(lib, "FAUCET_COOLDOWN") / 60).toBe(DOC_FACTS.faucetCooldownMin);
    expect(constOf(lib, "MIN_DELAY")).toBe(DOC_FACTS.timelockMinSec);
    expect(constOf(lib, "ADMIN_DELAY") / 3600).toBe(DOC_FACTS.adminDelayHours);
    expect(perpAdminDelay).toBe(constOf(lib, "ADMIN_DELAY"));
    expect(constOf(lib, "MAX_DELAY") / 86_400).toBe(DOC_FACTS.timelockMaxDays);
    expect(read("lib/price-feeds.ts")).toContain(`PYTH_MAX_AGE = ${DOC_FACTS.pythMaxAge}`);
  });

  it("quotes the same numbers as the app", () => {
    for (const m of markets) {
      expect(m.feeBps / 100).toBe(DOC_FACTS.feePct);
      expect(m.maintenanceBps / 100).toBe(DOC_FACTS.maintenancePct);
    }
    expect(LIVE_MARKET_COUNT).toBe(markets.filter((m) => !("paused" in m && m.paused)).length);
    for (const m of markets) expect(allText, m.symbol).toContain(`**${m.symbol}**`);
    const fees = read("lib/fees.ts");
    expect(fees).toContain(`MIN_FEE = ${DOC_FACTS.priorityFeeMin.toLocaleString("en-US").replace(/,/g, "_")}`);
    expect(fees).toContain(`MAX_FEE = ${DOC_FACTS.priorityFeeMax.toLocaleString("en-US").replace(/,/g, "_")}`);
    const session = read("components/session-key.tsx");
    for (const d of DOC_FACTS.sessionDurations) expect(session).toContain(`["${d}"`);
    expect(read("components/app-state.tsx")).toContain(`AGENT_FUND_SOL = ${DOC_FACTS.sessionGasSol}`);
    expect(read("lib/privacy/program.ts")).toContain(`MAX_VIEWERS = ${DOC_FACTS.maxViewers}`);
    expect(read("lib/privacy/program.ts")).toContain(`PRIVATE_SLOT_COUNT = ${DOC_FACTS.privateSlots}`);
    expect((read("lib/er.ts").match(/ER_SLOT_IDS = \[([^\]]+)\]/)?.[1].split(",").length)).toBe(DOC_FACTS.fastSlots);
    expect(read("components/trade/er-feeds.tsx")).toContain(`POLL_MS = ${DOC_FACTS.erFeedPollSec}_000`);
  });

  it("keeps the honesty rules", () => {
    for (const b of ["Solana · Standard", "MagicBlock · Fast", "MagicBlock · Private"]) expect(allText).toContain(b);
    expect(allText).toContain("Private balances hide amounts, not wallets");
    expect(allText.toLowerCase()).not.toMatch(/\banonym/);
    expect(allText.toLowerCase()).not.toContain("solflare");
    expect(allText).toMatch(/Planned, not built/);
  });

  it("search finds sections, subheadings and glossary terms", () => {
    expect(searchDocs("fee").map((h) => h.id)).toContain("trading");
    expect(searchDocs("arcium").map((h) => h.id)).toContain("roadmap");
    expect(searchDocs("slippage").map((h) => h.id)).toContain("g-slippage");
    expect(searchDocs("hype").map((h) => h.id)).toContain("markets");
    expect(searchDocs("   ")).toEqual([]);
  });
});
