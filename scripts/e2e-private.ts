/** Full private-mode lifecycle on devnet (MagicBlock Private ER / TEE) against this branch's program.
 *
 *  init + delegate (session key pays for the unlinkable slots) -> claim + private permissions -> open with a signed
 *  price -> observer checks (Solana, public ER, TEE without token, outsider, owner, viewer) -> viewer grant/revoke
 *  -> margin (owner and session key) -> 1-click open/close by session key -> settle-leak guard -> close -> keeper
 *  liquidation of an under-margined position -> exit to Solana -> settle. Prints a markdown table.
 *
 *  APP_URL=http://localhost:3077 pnpm tsx scripts/e2e-private.ts
 *  Log: ../solperp-notes/privacy-full/e2e-private.log (tokens redacted). */
import { existsSync } from "node:fs";
import { BN } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { DELEGATION_PROGRAM_ID, ER_RPC_URL, waitForOwner } from "../lib/er";
import * as perp from "../lib/perp";
import { erOpenPrivate, privacyInstructions, privateSlots, SLOT_SECRET_MESSAGE, slotSecretFromSignature } from "../lib/privacy/program";
import { TEE_RPC_URL, TEE_VALIDATOR, verifyTee } from "../lib/private-er";
import { connection, deployer, fund, ix, loadKey, program, reserveEr, send } from "./lib";
import { liquidateUnhealthy, livePrices, type PriceSource } from "./keeper";
import { explorerL1, logger, readPosition, readTx, rpc, sent, signTestPrice, teeExplorerTx, teeFor, teeSend, testMarketInfo, TEST_FEED, trustlessPrice, waitVisible } from "./private-lib";

const NOTES = process.env.NOTES || "../solperp-notes";
const log = logger(process.env.OUT || `${NOTES}/privacy-full/e2e-private.log`);
const S = `${NOTES}/secrets`;
function key(name: string) {
  const path = `${S}/${name}.json`;
  if (!existsSync(path)) throw new Error(`missing ${path}`);
  return loadKey(path);
}
const owner = key("privacy-e2e-owner"), viewer = key("privacy-e2e-viewer"), outsider = key("privacy-e2e-outsider"), agent = key("privacy-e2e-agent");
const backup = key("e2e-backup"), keeper = key("privacy-keeper"), oracleSigner = key("oracle-signer");
const px = privacyInstructions(program);
const SOL = perp.MARKETS.find((m) => m.symbol === "SOL")!;
const L1_URL = "https://api.devnet.solana.com";
const rows: string[][] = [];
const row = (...c: string[]) => rows.push(c);
const L1sig: Record<string, string> = {};
const l1 = async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) => (L1sig[label] = await send(label, ixs, ...signers));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);

async function testMarket(): Promise<perp.Market> {
  const { marketCount } = await program.account.protocol.fetch(perp.PROTOCOL);
  for (let i = perp.MARKETS.length; i < marketCount; i++) {
    const m = await program.account.market.fetchNullable(perp.marketPda(i));
    if (m && m.oracleCfg.kind === 1 && Buffer.from(m.params.feedId).toString("hex") === TEST_FEED) {
      const out = { ...testMarketInfo(i), address: perp.marketPda(i).toBase58() };
      perp.registerMarket(out.address, out);
      return out;
    }
  }
  const info = testMarketInfo(marketCount);
  await l1("list PRIVTEST devnet test market (SignedDemo)", [ix.addMarket(deployer.publicKey, info)], deployer);
  const out = { ...info, address: perp.marketPda(info.index).toBase58() };
  perp.registerMarket(out.address, out);
  return out;
}

async function main() {
  const startSol = await connection.getBalance(deployer.publicKey);
  log(`# Stalkit private mode e2e (devnet, MagicBlock TEE) — ${new Date().toISOString()}`);
  log(`program ${perp.PROGRAM_ID.toBase58()} | owner ${owner.publicKey.toBase58()} | viewer ${viewer.publicKey.toBase58()} | outsider ${outsider.publicKey.toBase58()} | session key ${agent.publicKey.toBase58()} | backup ${backup.publicKey.toBase58()} | keeper ${keeper.publicKey.toBase58()}`);
  const integrity = await verifyTee();
  log(`TEE integrity (Intel TDX quote): ${integrity.ok ? "PASS" : "FAIL"} — ${integrity.detail}`);
  row("TEE attestation", integrity.ok ? "PASS" : "FAIL", integrity.detail);

  // ---- funding (devnet only, small)
  const need: [Keypair, number][] = [[owner, 0.04], [agent, 0.03], [keeper, 0.01], [viewer, 0.002], [outsider, 0.002]];
  const fundIxs = [];
  for (const [k, sol] of need) if ((await connection.getBalance(k.publicKey)) < sol * 0.5 * LAMPORTS_PER_SOL) fundIxs.push(fund(k.publicKey, sol));
  if (fundIxs.length) await l1("fund test wallets", fundIxs, deployer);
  const testM = await testMarket();
  const markets = [SOL, testM];

  // ---- keeper Trader on the TEE (er_liquidate credits the liquidation fee to liquidator_trader)
  const kTrader = perp.traderPda(keeper.publicKey);
  const kInfo = await connection.getAccountInfo(kTrader);
  const kSetup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!kInfo) kSetup.push(ix.initTrader(keeper.publicKey, keeper.publicKey));
  if (!kInfo?.owner.equals(DELEGATION_PROGRAM_ID)) kSetup.push(ix.delegateAccount(keeper.publicKey, 0, kTrader, TEE_VALIDATOR));
  if (kSetup.length) await l1("keeper: init + delegate Trader to TEE", kSetup, keeper);

  // ---- L1 setup by the owner (public: these are normal Stalkit account txs)
  const t = await perp.fetchTrader(program, owner.publicKey);
  const setup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!t) setup.push(ix.initTrader(owner.publicKey, owner.publicKey));
  if (!t || t.collateral < 200) setup.push(ix.createTokenAccount(owner.publicKey), ix.faucet(owner.publicKey), ix.deposit(owner.publicKey, perp.usd(1000)));
  if (!(await perp.fetchErLedger(program, owner.publicKey))) setup.push(ix.initErLedger(owner.publicKey));
  if (!t?.backup) setup.push(ix.setBackup(owner.publicKey, backup.publicKey));
  setup.push(ix.approveAgent(owner.publicKey, agent.publicKey, now() + 3 * 3600));
  await l1("owner: trader, deposit, ledger, backup, approve session key", setup, owner);

  // ---- unlinkable slots: secret from a wallet signature, created and delegated by the SESSION KEY
  const secret = slotSecretFromSignature(nacl.sign.detached(new TextEncoder().encode(SLOT_SECRET_MESSAGE), owner.secretKey));
  const slots = privateSlots(owner.publicKey, secret, 2);
  const ref = (i: number, m = SOL) => ({ address: slots[i].address.toBase58(), market: m.address });
  log(`private slots: ${slots.map((s) => s.address.toBase58()).join(", ")} (seeded by sha256(owner || nonce), nonce never leaves the owner)`);
  const slotInfo = await connection.getMultipleAccountsInfo(slots.map((s) => s.address));
  const missing = slots.filter((_, i) => !slotInfo[i]);
  if (missing.length) await l1("session key: init_private_slot x" + missing.length, missing.map((s) => px.initPrivateSlot(agent.publicKey, s.seed)), agent);
  const pre = await connection.getAccountInfo(slots[0].address);
  const preOwnerBytes = pre ? pre.data.includes(Buffer.from(owner.publicKey.toBytes())) : null;
  log(`Solana: slot 0 data before delegation contains the owner's pubkey? ${preOwnerBytes}`);
  row("Slot on Solana before delegation", preOwnerBytes ? "LINKED" : "no owner bytes", `payer/signer = session key ${agent.publicKey.toBase58().slice(0, 6)}…`);

  const del: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  const [ti, li] = await connection.getMultipleAccountsInfo([perp.traderPda(owner.publicKey), perp.erLedgerPda(owner.publicKey)]);
  if (!ti?.owner.equals(DELEGATION_PROGRAM_ID)) del.push(px.delegatePrivateAccount(owner.publicKey, 0));
  // ER trades are bounded by capacity reserved on Solana first; PRIVTEST's liquidation demo opens 1000 notional.
  if (!li?.owner.equals(DELEGATION_PROGRAM_ID)) await reserveEr(owner, [SOL, testM], 1200);
  if (!li?.owner.equals(DELEGATION_PROGRAM_ID)) del.push(px.delegatePrivateAccount(owner.publicKey, 1));
  if (del.length) await l1("owner: delegate Trader + ErLedger to TEE (with permission rent)", del, owner);
  const slotDel = slots.filter((_, i) => !(slotInfo[i]?.owner.equals(DELEGATION_PROGRAM_ID)));
  if (slotDel.length) await l1("session key: delegate private slots to TEE", slotDel.map((s) => px.delegatePrivateSlot(agent.publicKey, s.seed)), agent);

  // ---- TEE tokens (one wallet signature each; cached)
  const [O, V, X, A, K] = [await teeFor(owner), await teeFor(viewer), await teeFor(outsider), await teeFor(agent), await teeFor(keeper)];
  log("TEE auth tokens obtained for owner, viewer, outsider, session key, keeper (redacted)");
  for (const a of [perp.traderPda(owner.publicKey), perp.erLedgerPda(owner.publicKey), ...slots.map((s) => s.address)]) {
    if (!(await waitVisible(O.url, a))) throw new Error(`${a.toBase58()} never appeared on the TEE`);
  }

  // ---- leftovers from an interrupted run: close whatever is still open
  for (let i = 0; i < slots.length; i++) {
    const r = await readPosition(O.url, slots[i].address);
    const p = typeof r.position === "object" ? r.position : null;
    if (p && p.size > 0) {
      const m = p.market === testM.address ? testM : SOL;
      const prices = m === testM ? [signTestPrice(oracleSigner, testM.address, 100, now() - 2)] : [];
      await teeSend(O.conn, `cleanup: close leftover position in slot ${i}`, [ix.erClose(owner.publicKey, owner.publicKey, ref(i, m))], [owner], prices, log);
    }
  }

  // ---- claim + private permissions, in one TEE transaction, before any trade
  const targets = [perp.traderPda(owner.publicKey), perp.erLedgerPda(owner.publicKey), ...slots.map((s) => s.address)];
  await teeSend(O.conn, "owner: claim 2 slots + er_set_privacy(trader, ledger, slots; viewers=[])", [px.claimSlot(owner.publicKey, owner.publicKey, slots[0]), px.claimSlot(owner.publicKey, owner.publicKey, slots[1]), px.setPrivacy(owner.publicKey, owner.publicKey, targets, [], true)], [owner], [], log);

  // ---- open with on-chain trustless ER price (MagicBlock Lazer)
  const solPx = (await trustlessPrice(O.conn, SOL, "er")).price;
  const size = Number(((20 * 3) / solPx).toFixed(4));
  const openSig = await teeSend(O.conn, `owner: open SOL LONG ${size} (margin 20, ~3x)`, [erOpenPrivate(program, owner.publicKey, owner.publicKey, SOL, slots[0].address, { long: true, size: perp.qty(size), margin: perp.usd(20) })], [owner], [], log);
  await sleep(2000);

  // ---- observers
  const observers: [string, string][] = [["Solana devnet (public)", L1_URL], ["MagicBlock public ER (devnet-as)", ER_RPC_URL], ["TEE, no token", TEE_RPC_URL], ["TEE, outsider token", X.url], ["TEE, viewer token (not granted)", V.url], ["TEE, owner token", O.url], ["TEE, keeper token", K.url], ["TEE, backup token", (await teeFor(backup)).url]];
  log("\n## Observer checks on the open position");
  for (const [label, url] of observers) {
    const p = await readPosition(url, slots[0].address);
    const tr = await readPosition(url, perp.traderPda(owner.publicKey));
    const tx = url === L1_URL || url === ER_RPC_URL ? "n/a (tx only exists on the TEE)" : await readTx(url, openSig);
    log(`- ${label}: position -> ${p.summary}; trader -> ${tr.visible ? "visible" : "hidden"}; open tx -> ${tx}`);
    row(`Observer: ${label}`, p.visible ? (typeof p.position === "object" && p.position && p.position.size > 0 ? "SEES POSITION" : "sees empty pre-delegation snapshot") : "hidden (null)", `open tx: ${tx}`);
  }
  const gpa = await rpc(X.url, "getProgramAccounts", [perp.PROGRAM_ID.toBase58(), { encoding: "base64", filters: [{ dataSize: 186 }] }]);
  const gpaO = await rpc(O.url, "getProgramAccounts", [perp.PROGRAM_ID.toBase58(), { encoding: "base64", filters: [{ dataSize: 186 }] }]);
  log(`- TEE getProgramAccounts(private slots): outsider sees ${Array.isArray(gpa.json?.result) ? gpa.json.result.length : JSON.stringify(gpa.json?.error)}, owner sees ${Array.isArray(gpaO.json?.result) ? gpaO.json.result.length : "?"}`);
  const sfa = await rpc(TEE_RPC_URL, "getSignaturesForAddress", [owner.publicKey.toBase58(), { limit: 20 }]);
  log(`- TEE getSignaturesForAddress(owner) without token: ${Array.isArray(sfa.json?.result) ? `${sfa.json.result.length} signature(s) (known leak: tx existence/timing)` : JSON.stringify(sfa.json?.error)}`);
  row("TEE getProgramAccounts (outsider / owner)", `${Array.isArray(gpa.json?.result) ? gpa.json.result.length : "err"} / ${Array.isArray(gpaO.json?.result) ? gpaO.json.result.length : "err"}`, "");
  row("TEE getSignaturesForAddress(owner), no token", Array.isArray(sfa.json?.result) ? `${sfa.json.result.length} sigs` : "err", "leak: existence + timing");

  // ---- selective reveal: grant the viewer the position only (not the trader account), then revoke
  const grant = await teeSend(O.conn, "owner: reveal position to viewer (er_set_privacy slot0, viewers=[viewer])", [px.setPrivacy(owner.publicKey, owner.publicKey, [slots[0].address], [viewer.publicKey], true)], [owner], [], log);
  await sleep(1500);
  const vGrant = await readPosition(V.url, slots[0].address), vTrader = await readPosition(V.url, perp.traderPda(owner.publicKey)), xGrant = await readPosition(X.url, slots[0].address);
  log(`- viewer after grant: ${vGrant.summary}; viewer trader account: ${vTrader.visible ? "visible" : "hidden"}; outsider: ${xGrant.summary}`);
  row("Viewer after grant", vGrant.visible ? "SEES POSITION" : "hidden", `trader still ${vTrader.visible ? "visible" : "hidden"}; outsider ${xGrant.visible ? "SEES" : "hidden"}; ${teeExplorerTx(grant)}`);
  const revoke = await teeSend(O.conn, "owner: revoke viewer (er_set_privacy slot0, viewers=[])", [px.setPrivacy(owner.publicKey, owner.publicKey, [slots[0].address], [], true)], [owner], [], log);
  await sleep(1500);
  const vRevoke = await readPosition(V.url, slots[0].address);
  log(`- viewer after revoke: ${vRevoke.summary}`);
  row("Viewer after revoke", vRevoke.visible ? "STILL SEES" : "hidden (null)", teeExplorerTx(revoke));

  // ---- margin: owner adds, session key removes (1-click path)
  await teeSend(O.conn, "owner: add_margin 5", [ix.addMargin(owner.publicKey, ref(0), perp.usd(5))], [owner], [], log);
  await teeSend(A.conn, "session key: agent_remove_margin 5", [ix.agentRemoveMargin(agent.publicKey, owner.publicKey, ref(0), perp.usd(5))], [agent], [], log);
  // ---- 1-click: session key opens and closes in slot 1
  await teeSend(A.conn, "session key: open SOL SHORT in slot 1", [erOpenPrivate(program, agent.publicKey, owner.publicKey, SOL, slots[1].address, { long: false, size: perp.qty(size), margin: perp.usd(15) }, true)], [agent], [], log);
  await teeSend(A.conn, "session key: close slot 1", [ix.erClose(agent.publicKey, owner.publicKey, ref(1), true)], [agent], [], log);

  // ---- settle-leak guard, enforced on chain inside the TEE
  for (const [label, undelegate] of [["exit with an open private position", true], ["snapshot to Solana in a private session", false]] as const) {
    const r = await teeSend(O.conn, `owner: commit_er (${label}) — MUST FAIL`, [ix.commitEr(owner.publicKey, owner.publicKey, [ref(0)], undelegate)], [owner], [], log).then(() => "ACCEPTED (bad)", (e: Error) => e.message);
    log(`- guard (${label}): ${r}`);
    row(`Guard: ${label}`, /PrivatePositionOpen|PrivateSession/.test(r) ? "refused" : r, r.match(/Error Code: (\w+)/)?.[1] ?? "");
  }

  const closeSig = await teeSend(O.conn, "owner: close SOL LONG", [ix.erClose(owner.publicKey, owner.publicKey, ref(0))], [owner], [], log);
  row("Close position (TEE)", "ok", teeExplorerTx(closeSig));

  // ---- keeper liquidation of a deliberately under-margined position (SignedDemo PRIVTEST market)
  const t0 = now() - 2;
  const liqOpen = await teeSend(O.conn, "owner: open PRIVTEST LONG 10 @ 100, margin 110 (9.1x)", [erOpenPrivate(program, owner.publicKey, owner.publicKey, testM, slots[1].address, { long: true, size: perp.qty(10), margin: perp.usd(110) })], [owner], [signTestPrice(oracleSigner, testM.address, 100, t0)], log);
  const crashed: PriceSource = async (m, c) => (m.address === testM.address ? { price: 90, ix: signTestPrice(oracleSigner, testM.address, 90, now() - 2) } : livePrices(m, c));
  log("\n## Keeper (member of every private account) scans the TEE with its own token; PRIVTEST oracle price now 90");
  if (!(await waitVisible(K.url, kTrader))) throw new Error("keeper Trader not visible on TEE");
  const liqSigs = await liquidateUnhealthy(keeper, markets, crashed, log);
  const after = await readPosition(O.url, slots[1].address);
  log(`- slot 1 after keeper: ${after.summary}`);
  row("Keeper liquidation (TEE)", liqSigs.length ? "liquidated" : "NOT LIQUIDATED", liqSigs.map(teeExplorerTx).join(" ") || "-");

  // ---- exit: everything closed -> commit + undelegate trader, ledger and both slots
  const exitSig = await teeSend(O.conn, "owner: exit & settle (commit_er undelegate, all positions closed)", [ix.commitEr(owner.publicKey, owner.publicKey, [ref(0), ref(1)], true)], [owner], [], log);
  for (const a of targets) if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 60_000))) throw new Error(`${a.toBase58()} did not return to Solana`);
  const back = await readPosition(L1_URL, slots[0].address), back1 = await readPosition(L1_URL, slots[1].address);
  log(`- Solana after exit: slot0 ${back.summary}; slot1 ${back1.summary}`);
  row("Slots on Solana after exit", [back, back1].every((b) => typeof b.position === "object" && b.position && b.position.size === 0 && b.position.owner === PublicKey.default.toBase58()) ? "zeroed, owner cleared" : "LEAK", teeExplorerTx(exitSig));
  const ledger = await perp.fetchErLedger(program, owner.publicKey);
  log(`- ErLedger deltas now public on Solana (residual leak, aggregate per market): ${JSON.stringify(ledger?.deltas)}`);
  if (ledger?.deltas.length) await l1("settle_er_market (permissionless)", ledger.deltas.map((d) => ix.settleErMarket(owner.publicKey, d.market)), deployer);
  const tAfter = await perp.fetchTrader(program, owner.publicKey);
  log(`- Trader collateral now public on Solana: ${tAfter?.collateral} mUSDC (net session result: residual leak)`);
  row("Public after exit", "net collateral + per-market pool/OI deltas", `collateral ${tAfter?.collateral}`);

  // ---- summary
  const endSol = await connection.getBalance(deployer.publicKey);
  log("\n## Summary\n");
  log("| Check | Result | Detail |\n|---|---|---|");
  for (const r of rows) log(`| ${r.join(" | ")} |`);
  log("\n## Transactions\n");
  log("| Step | Layer | Explorer |\n|---|---|---|");
  for (const [k, v] of Object.entries(L1sig)) log(`| ${k} | Solana | ${explorerL1(v)} |`);
  for (const s of sent) log(`| ${s.step} | TEE (${s.ms} ms) | ${teeExplorerTx(s.sig)} |`);
  log(`\nopen tx ${openSig}; liquidation open ${liqOpen}`);
  log(`Deployer SOL: ${(startSol / 1e9).toFixed(6)} -> ${(endSol / 1e9).toFixed(6)} (spent ${((startSol - endSol) / 1e9).toFixed(6)})`);
  log("DONE");
}

main().then(() => process.exit(0), (e) => { log("FATAL:", e instanceof Error ? e.stack ?? e.message : String(e)); process.exit(1); });
