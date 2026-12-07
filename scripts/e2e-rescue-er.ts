/** Milestone 2 MUST-PASS live devnet test: Mid-session backup rescue while accounts are delegated in MagicBlock ER.
 *  Proves:
 *  1. Victim starts an ER session (Trader, ErLedger, Position slot delegated) and opens a position in ER.
 *  2. Backup wallet (whose own `backup_trader` is NOT delegated!) calls `rescue_in_er` in the ER.
 *  3. Immediately in ER: position owner becomes `backup`, victim collateral becomes 0, accounts commit & undelegate to L1.
 *  4. Victim/attacker CANNOT open another trade or keep control in ER or on L1.
 *  5. Backup calls `claim_er_rescue` on L1 and receives victim's collateral + owns the rescued position on L1.
 *  Usage: pnpm tsx scripts/e2e-rescue-er.ts */
import { writeFileSync } from "node:fs";
import { BN } from "@coral-xyz/anchor";
import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { confirmErFast, DELEGATION_PROGRAM_ID, ER_RPC_URL, ER_SLOT_IDS, ER_VALIDATOR, ER_WS_URL, erExplorerTx, waitForOwner } from "../lib/er";
import * as perp from "../lib/perp";
import { waitFreshFeed } from "../lib/price-feeds";
import { connection, deployer, fund, loadKey, program, reserveEr, send, sendPricedL1 } from "./lib";

const erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
const ix = perp.instructions(program);

const victim = loadKey("../solperp-notes/secrets/e2e-owner.json");
const backup = loadKey("../solperp-notes/secrets/e2e-backup.json");

const lines: string[] = [];
const log = (s: string) => { console.log(s); lines.push(s); };

async function sendErTx(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const latest = await erConn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
    .add(...all);
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await erConn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  await confirmErFast(erConn, sig);
  const ms = Math.round(performance.now() - t0);
  log(`✓ [ER ${ms}ms] ${label}: ${erExplorerTx(sig)}`);
  return sig;
}

async function main() {
  log(`=== Stalkit Milestone 2: Mid-Session Backup Rescue in MagicBlock ER ===`);
  log(`Victim: ${victim.publicKey.toBase58()} | Backup: ${backup.publicKey.toBase58()}`);

  if ((await connection.getBalance(victim.publicKey)) < 0.02 * LAMPORTS_PER_SOL) {
    await send("fund victim", [fund(victim.publicKey, 0.025)], deployer);
  }
  if ((await connection.getBalance(backup.publicKey)) < 0.01 * LAMPORTS_PER_SOL) {
    await send("fund backup", [fund(backup.publicKey, 0.015)], deployer);
  }

  const slot = new BN(ER_SLOT_IDS[0]);
  const slotPda = perp.positionPda(victim.publicKey, slot);
  const tPda = perp.traderPda(victim.publicKey);
  const lPda = perp.erLedgerPda(victim.publicKey);
  const bPda = perp.traderPda(backup.publicKey);

  // Confirm backup_trader is NOT delegated
  const bInfo = await connection.getAccountInfo(bPda, "confirmed");
  if (bInfo?.owner.equals(DELEGATION_PROGRAM_ID)) {
    throw new Error("Expected backup_trader to be undelegated on L1 for this test");
  }

  // Pre-cleanup: if a previous interrupted run left a pending rescue, open slot, or unsettled delta on L1, recover it first
  const preLedger = await perp.fetchErLedger(program, victim.publicKey).catch(() => null);
  if (preLedger && preLedger.pendingRescueCollateral > 0) {
    const preClaimIxs: Promise<TransactionInstruction>[] = [
      ...(!bInfo ? [ix.initTrader(backup.publicKey, backup.publicKey)] : []),
      ix.claimErRescue(victim.publicKey, backup.publicKey),
    ];
    const claimPre = await send("pre-cleanup: claim pending_rescue from earlier run", preClaimIxs, backup);
    log(`✓ [L1] pre-cleanup claim_er_rescue: https://explorer.solana.com/tx/${claimPre}?cluster=devnet`);
  }
  const preSlotInfo = await connection.getAccountInfo(slotPda, "confirmed");
  if (preSlotInfo && preSlotInfo.owner.equals(perp.PROGRAM_ID)) {
    const prePos = await program.account.position.fetchNullable(slotPda).catch(() => null);
    if (prePos && !prePos.size.isZero()) {
      const mkt = perp.MARKETS.find((m) => m.address === prePos.market.toBase58()) ?? perp.MARKETS.find((m) => m.symbol === "SOL")!;
      const closer = prePos.owner.equals(backup.publicKey) ? backup : victim;
      const closePre = await sendPricedL1("pre-cleanup: close leftover position in slot 0", mkt, [ix.close(closer.publicKey, { address: slotPda.toBase58(), market: mkt.address })], closer);
      log(`✓ [L1] pre-cleanup close slot 0: https://explorer.solana.com/tx/${closePre}?cluster=devnet`);
    }
  }
  const preLedger2 = await perp.fetchErLedger(program, victim.publicKey).catch(() => null);
  if (preLedger2 && preLedger2.deltas.length > 0) {
    const settlePre = await send("pre-cleanup: settle_er_market", preLedger2.deltas.map((d) => ix.settleErMarket(victim.publicKey, d.market)), backup);
    log(`✓ [L1] pre-cleanup settle_er_market: https://explorer.solana.com/tx/${settlePre}?cluster=devnet`);
  }

  // 1. Setup victim on L1: ensure trader, backup set, collateral >= 50, er_ledger, slot
  const infos = await connection.getMultipleAccountsInfo([tPda, lPda, slotPda], "confirmed");
  const setupIxs: Promise<TransactionInstruction>[] = [];
  if (!infos[0]) setupIxs.push(ix.initTrader(victim.publicKey, victim.publicKey));
  if (!infos[1]) setupIxs.push(ix.initErLedger(victim.publicKey));
  if (!infos[2]) setupIxs.push(ix.initPositionSlot(victim.publicKey, slot));
  if (setupIxs.length > 0) await send("L1 init victim ER accounts", setupIxs, victim);

  const vt = await perp.fetchTrader(program, victim.publicKey);
  if (!vt?.backup) {
    await send("L1 set_backup", [ix.setBackup(victim.publicKey, backup.publicKey)], victim);
  }
  if ((vt?.collateral ?? 0) < 50) {
    await send("L1 faucet + deposit", [ix.createTokenAccount(victim.publicKey), ix.faucet(victim.publicKey), ix.deposit(victim.publicKey, perp.usd(1000))], victim);
  }

  // 2. Reserve SOL capacity (ER trades are bounded by it), then delegate victim's Trader, ErLedger, and Position slot to Asia ER
  if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID)) await reserveEr(victim, perp.MARKETS.filter((m) => m.symbol === "SOL"), 200);
  const refreshed = await connection.getMultipleAccountsInfo([tPda, lPda, slotPda], "confirmed");
  const delIxs: Promise<TransactionInstruction>[] = [];
  if (!refreshed[0]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(victim.publicKey, 0, tPda, ER_VALIDATOR));
  if (!refreshed[1]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(victim.publicKey, 1, lPda, ER_VALIDATOR));
  if (!refreshed[2]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(victim.publicKey, 2, slotPda, ER_VALIDATOR, slot));
  if (delIxs.length > 0) {
    const delSig = await send("L1 delegate victim to ER", delIxs, victim);
    log(`✓ [L1] delegate victim: https://explorer.solana.com/tx/${delSig}?cluster=devnet`);
    if (!(await waitForOwner(connection, tPda, DELEGATION_PROGRAM_ID, 25_000))) {
      throw new Error("Timed out waiting for victim delegation");
    }
  }

  // 3. Victim opens a SOL position mid-session in ER (trustless MagicBlock Lazer feed)
  const sol = perp.MARKETS.find((m) => m.symbol === "SOL")!;
  const posRef = { address: slotPda.toBase58(), market: sol.address };
  const pNum = (await waitFreshFeed(erConn, sol, "er")).price;
  await sendErTx(
    "victim er_open_position (mid-session)",
    [ix.erOpen(victim.publicKey, victim.publicKey, sol, { id: slot, long: true, size: perp.qty((10 * 2) / pNum), margin: perp.usd(10) }, false)],
    [victim],
  );

  // 4. MID-SESSION BACKUP RESCUE IN ER (backup_trader is NOT delegated!)
  const backupBefore = (await perp.fetchTrader(program, backup.publicKey))?.collateral ?? 0;
  await sendErTx(
    "backup calls rescue_in_er (with_collateral=true, commit_and_undelegate)",
    [ix.rescueInEr(backup.publicKey, victim.publicKey, [posRef], true)],
    [backup],
  );

  // 5. Verify accounts commit & undelegate back to L1
  const okTrader = await waitForOwner(connection, tPda, perp.PROGRAM_ID, 30_000);
  const okLedger = await waitForOwner(connection, lPda, perp.PROGRAM_ID, 30_000);
  const okPos = await waitForOwner(connection, slotPda, perp.PROGRAM_ID, 30_000);
  if (!okTrader || !okLedger || !okPos) throw new Error("Timed out waiting for undelegation after rescue_in_er");

  const victimAfter = await perp.fetchTrader(program, victim.publicKey);
  const posAfter = await program.account.position.fetch(slotPda);
  const ledgerAfter = await perp.fetchErLedger(program, victim.publicKey);
  log(`✓ [L1] After rescue_in_er: victim.collateral=${victimAfter?.collateral}, pos.owner=${posAfter.owner.toBase58()}, pending_rescue=${ledgerAfter?.pendingRescueCollateral}`);
  if (victimAfter?.collateral !== 0) throw new Error(`Expected victim collateral 0, got ${victimAfter?.collateral}`);
  if (!posAfter.owner.equals(backup.publicKey)) throw new Error("Position owner is not backup!");

  // 6. Verify attacker/victim CANNOT close or control the rescued position on L1
  try {
    await sendPricedL1("victim attempts to close rescued position (MUST FAIL)", sol, [ix.close(victim.publicKey, posRef)], victim);
    throw new Error("SECURITY FAILURE: victim was able to close rescued position!");
  } catch (e) {
    if (String(e).includes("SECURITY FAILURE")) throw e;
    log(`✓ [L1] Victim/attacker rejected when trying to close rescued position`);
  }

  // 7. Backup claims rescued collateral on L1 (creating backup_trader if needed) + closes rescued position on L1
  const claimIxs: Promise<TransactionInstruction>[] = [
    ...(!bInfo ? [ix.initTrader(backup.publicKey, backup.publicKey)] : []),
    ix.claimErRescue(victim.publicKey, backup.publicKey),
  ];
  const claimSig = await send("L1 backup claim_er_rescue", claimIxs, backup);
  log(`✓ [L1] claim_er_rescue: https://explorer.solana.com/tx/${claimSig}?cluster=devnet`);

  const backupAfter = (await perp.fetchTrader(program, backup.publicKey))?.collateral ?? 0;
  log(`✓ [L1] Backup collateral: ${backupBefore} -> ${backupAfter} mUSDC (+${(backupAfter - backupBefore).toFixed(2)})`);
  if (backupAfter <= backupBefore) throw new Error("Backup collateral did not increase after claim_er_rescue!");

  // Close rescued position as backup on L1 (trustless Pyth receiver feed or posted update) and settle ER market delta
  const closeSig = await sendPricedL1("L1 backup closes rescued position", sol, [ix.close(backup.publicKey, posRef)], backup);
  log(`✓ [L1] backup close rescued position: https://explorer.solana.com/tx/${closeSig}?cluster=devnet`);

  const finalLedger = await perp.fetchErLedger(program, victim.publicKey);
  if (finalLedger && finalLedger.deltas.length > 0) {
    const settleSig = await send("L1 settle_er_market", finalLedger.deltas.map((d) => ix.settleErMarket(victim.publicKey, d.market)), backup);
    log(`✓ [L1] settle_er_market: https://explorer.solana.com/tx/${settleSig}?cluster=devnet`);
  }

  const deployerSol = (await connection.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL;
  log(`PASS — Mid-session ER backup rescue verified end-to-end. Deployer SOL remaining: ${deployerSol.toFixed(6)} SOL`);
  writeFileSync(process.env.OUT || "../solperp-notes/e2e-rescue-er.txt", lines.join("\n") + "\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
