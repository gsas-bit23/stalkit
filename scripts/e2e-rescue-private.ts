/** MUST-PASS rescue, private edition: mid-session backup rescue while the victim's accounts are delegated to the
 *  MagicBlock Private ER (TEE). The backup is a member of every private account, so it can see the position and
 *  run `rescue_in_er` on the TEE with its own token; then `claim_er_rescue` on Solana.
 *  Emergency leak (by design): the rescued position is committed to Solana in plaintext so the backup can manage it.
 *
 *  APP_URL=http://localhost:3077 pnpm tsx scripts/e2e-rescue-private.ts   Log: ../solperp-notes/privacy-full/e2e-rescue-private.log */
import { existsSync } from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, type TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { DELEGATION_PROGRAM_ID, waitForOwner } from "../lib/er";
import * as perp from "../lib/perp";
import { erOpenPrivate, privacyInstructions, privateSlots, SLOT_SECRET_MESSAGE, slotSecretFromSignature } from "../lib/privacy/program";
import { TEE_RPC_URL } from "../lib/private-er";
import { connection, deployer, fund, ix, loadKey, program, send, sendPricedL1 } from "./lib";
import { explorerL1, logger, readPosition, teeExplorerTx, teeFor, teeSend, trustlessPrice, waitVisible } from "./private-lib";

const NOTES = process.env.NOTES || "../solperp-notes";
const log = logger(process.env.OUT || `${NOTES}/privacy-full/e2e-rescue-private.log`);
const key = (n: string) => { const p = `${NOTES}/secrets/${n}.json`; if (!existsSync(p)) throw new Error(`missing ${p}`); return loadKey(p); };
const victim = key("privacy-e2e-victim"), backup = key("e2e-backup"), agent = key("privacy-e2e-agent"), outsider = key("privacy-e2e-outsider");
const px = privacyInstructions(program);
const SOL = perp.MARKETS.find((m) => m.symbol === "SOL")!;
const now = () => Math.floor(Date.now() / 1000);
const fail = (m: string): never => { throw new Error(m); };

async function main() {
  log(`# Private (TEE) mid-session rescue — ${new Date().toISOString()}`);
  log(`program ${perp.PROGRAM_ID.toBase58()} | victim ${victim.publicKey.toBase58()} | backup ${backup.publicKey.toBase58()} | session key ${agent.publicKey.toBase58()}`);
  const f: TransactionInstruction[] = [];
  for (const [k, sol] of [[victim, 0.03], [agent, 0.02], [backup, 0.01]] as [Keypair, number][]) if ((await connection.getBalance(k.publicKey)) < sol * 0.5 * LAMPORTS_PER_SOL) f.push(fund(k.publicKey, sol));
  if (f.length) await send("fund", f, deployer);

  const bTrader = perp.traderPda(backup.publicKey);
  if ((await connection.getAccountInfo(bTrader))?.owner.equals(DELEGATION_PROGRAM_ID)) fail("backup trader must not be delegated");
  const t = await perp.fetchTrader(program, victim.publicKey);
  const setup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!t) setup.push(ix.initTrader(victim.publicKey, victim.publicKey));
  if (!t || t.collateral < 100) setup.push(ix.createTokenAccount(victim.publicKey), ix.faucet(victim.publicKey), ix.deposit(victim.publicKey, perp.usd(1000)));
  if (!(await perp.fetchErLedger(program, victim.publicKey))) setup.push(ix.initErLedger(victim.publicKey));
  if (!t?.backup) setup.push(ix.setBackup(victim.publicKey, backup.publicKey));
  setup.push(ix.approveAgent(victim.publicKey, agent.publicKey, now() + 3600));
  const s0 = await send("victim: trader, deposit, ledger, backup, session key", setup, victim);

  const [slot] = privateSlots(victim.publicKey, slotSecretFromSignature(nacl.sign.detached(new TextEncoder().encode(SLOT_SECRET_MESSAGE), victim.secretKey)), 1);
  const ref = { address: slot.address.toBase58(), market: SOL.address };
  // Pre-cleanup: if a previous interrupted run left a pending rescue, open rescued slot, or unsettled delta on L1, clear it first
  const preLed = await perp.fetchErLedger(program, victim.publicKey).catch(() => null);
  if (preLed && preLed.pendingRescueCollateral > 0) await send("pre-cleanup: claim_er_rescue", [ix.claimErRescue(victim.publicKey, backup.publicKey)], backup);
  const preSlot = await connection.getAccountInfo(slot.address, "confirmed");
  if (preSlot && preSlot.owner.equals(perp.PROGRAM_ID)) {
    const prePos = await program.account.position.fetchNullable(slot.address).catch(() => null);
    if (prePos && !prePos.size.isZero()) {
      const closer = prePos.owner.equals(backup.publicKey) ? backup : victim;
      await sendPricedL1("pre-cleanup: close leftover rescued slot", SOL, [ix.close(closer.publicKey, ref)], closer);
    }
  }
  const preLed2 = await perp.fetchErLedger(program, victim.publicKey).catch(() => null);
  if (preLed2?.deltas.length) await send("pre-cleanup: settle_er_market", preLed2.deltas.map((d) => ix.settleErMarket(victim.publicKey, d.market)), backup);
  if (!(await connection.getAccountInfo(slot.address))) await send("session key: init_private_slot", [px.initPrivateSlot(agent.publicKey, slot.seed)], agent);
  const s1 = await send("victim: delegate Trader + ErLedger to TEE", [px.delegatePrivateAccount(victim.publicKey, 0), px.delegatePrivateAccount(victim.publicKey, 1)], victim);
  const s2 = await send("session key: delegate private slot to TEE", [px.delegatePrivateSlot(agent.publicKey, slot.seed)], agent);

  const V = await teeFor(victim), B = await teeFor(backup), X = await teeFor(outsider);
  const targets = [perp.traderPda(victim.publicKey), perp.erLedgerPda(victim.publicKey), slot.address];
  for (const a of targets) if (!(await waitVisible(V.url, a))) fail(`${a.toBase58()} not on TEE`);
  await teeSend(V.conn, "victim: claim slot + er_set_privacy", [px.claimSlot(victim.publicKey, victim.publicKey, slot), px.setPrivacy(victim.publicKey, victim.publicKey, targets, [], true)], [victim], [], log);
  await trustlessPrice(V.conn, SOL, "er");
  const open = await teeSend(V.conn, "victim: open SOL LONG (mid-session, private)", [erOpenPrivate(program, victim.publicKey, victim.publicKey, SOL, slot.address, { long: true, size: perp.qty(0.3), margin: perp.usd(10) })], [victim], [], log);
  await new Promise((r) => setTimeout(r, 1500));
  const seenB = await readPosition(B.url, slot.address), seenX = await readPosition(X.url, slot.address);
  log(`- backup (member) sees: ${seenB.summary}`);
  log(`- outsider sees: ${seenX.summary}`);
  if (!seenB.visible || seenX.visible) fail("visibility wrong");

  const collateral = (await readPosition(V.url, perp.traderPda(victim.publicKey))).visible;
  log(`- victim trader visible to victim on TEE: ${collateral}`);
  const rescue = await teeSend(B.conn, "BACKUP: rescue_in_er on the TEE (with collateral, commit + undelegate)", [ix.rescueInEr(backup.publicKey, victim.publicKey, [ref], true)], [backup], [], log);
  for (const a of targets) if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 60_000))) fail(`${a.toBase58()} did not return to Solana`);

  const vAfter = await perp.fetchTrader(program, victim.publicKey);
  const pos = await program.account.position.fetch(slot.address);
  const led = await perp.fetchErLedger(program, victim.publicKey);
  log(`- Solana after rescue: victim collateral ${vAfter?.collateral}, position owner ${pos.owner.toBase58()}, size ${Number(pos.size) / 1e9}, pending rescue ${led?.pendingRescueCollateral} -> ${led?.pendingRescueTo}`);
  if (vAfter?.collateral !== 0 || !pos.owner.equals(backup.publicKey)) fail("rescue did not move position/collateral");

  const blocked = await sendPricedL1("victim tries to close the rescued position (MUST FAIL)", SOL, [ix.close(victim.publicKey, ref)], victim).then(() => false, () => true);
  log(`- victim/attacker blocked on Solana: ${blocked}`);
  if (!blocked) fail("SECURITY FAILURE: victim closed rescued position");

  const before = (await perp.fetchTrader(program, backup.publicKey))?.collateral ?? 0;
  const claim = await send("backup: claim_er_rescue", [ix.claimErRescue(victim.publicKey, backup.publicKey)], backup);
  const close = await sendPricedL1("backup: close rescued position on Solana", SOL, [ix.close(backup.publicKey, ref)], backup);
  const fin = await perp.fetchErLedger(program, victim.publicKey);
  if (fin?.deltas.length) await send("settle_er_market", fin.deltas.map((d) => ix.settleErMarket(victim.publicKey, d.market)), backup);
  const after = (await perp.fetchTrader(program, backup.publicKey))?.collateral ?? 0;
  log(`- backup collateral ${before} -> ${after}`);
  if (after <= before) fail("backup did not receive collateral");

  log("\n| Step | Layer | Explorer |\n|---|---|---|");
  for (const [k, v] of [["victim setup", s0], ["delegate Trader+ErLedger", s1], ["session key delegates slot", s2], ["claim_er_rescue", claim], ["backup closes rescued position", close]]) log(`| ${k} | Solana | ${explorerL1(v)} |`);
  for (const [k, v] of [["victim open (private)", open], ["backup rescue_in_er", rescue]]) log(`| ${k} | TEE | ${teeExplorerTx(v)} |`);
  log(`\nLeak (emergency path): the rescued position was committed to Solana in plaintext so the backup can manage it there. TEE: ${TEE_RPC_URL}`);
  log("PASS — private mid-session rescue verified end-to-end");
}

main().then(() => process.exit(0), (e) => { log("FATAL:", e instanceof Error ? e.stack ?? e.message : String(e)); process.exit(1); });
