/** Devnet proof for HSP-4a: Fast ER (devnet-as) and Private TEE (devnet-tee) open + close on SOL and a
 *  second Lazer market (default BTC), trustless MagicBlock Lazer prices only, then exit to Solana.
 *
 *  pnpm tsx scripts/e2e-venues.ts [SECOND_SYMBOL]   Log: /workspace/solperp-notes/v2/e2e-venues.txt */
import { existsSync } from "node:fs";
import { BN } from "@coral-xyz/anchor";
import { Connection, LAMPORTS_PER_SOL, Transaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { confirmErFast, DELEGATION_PROGRAM_ID, ER_RPC_URL, ER_SLOT_IDS, ER_VALIDATOR, ER_WS_URL, erExplorerTx, waitForOwner } from "../lib/er";
import * as perp from "../lib/perp";
import { waitFreshFeed } from "../lib/price-feeds";
import { erOpenPrivate, privacyInstructions, privateSlots, SLOT_SECRET_MESSAGE, slotSecretFromSignature } from "../lib/privacy/program";
import { connection, deployer, fund, ix, loadKey, program, send } from "./lib";
import { logger, teeExplorerTx, teeFor, teeSend, waitVisible } from "./private-lib";

const NOTES = process.env.NOTES || "../solperp-notes";
const log = logger(process.env.OUT || `${NOTES}/v2/e2e-venues-phase0.txt`);
const path = `${NOTES}/secrets/v2-hermes-trader.json`;
if (!existsSync(path)) throw new Error("run scripts/e2e-hermes-standard.ts first (creates the test wallet)");
const trader = loadKey(path);
const erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
const px = privacyInstructions(program);
const SOL = perp.MARKETS.find((m) => m.symbol === "SOL")!;
const OTHER = perp.MARKETS.find((m) => m.symbol === (process.argv[2] ?? "BTC"))!;
const fail = (m: string): never => { throw new Error(m); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendEr(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const { blockhash, lastValidBlockHeight } = await erConn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...all);
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await erConn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  await confirmErFast(erConn, sig, 30_000);
  log(`✓ [Fast ER ${Math.round(performance.now() - t0)}ms] ${label}\n  ${erExplorerTx(sig)}`);
  return sig;
}
/** Size worth ~$25 at the venue's current Lazer price. */
const sizeFor = async (conn: Connection, m: perp.Market) => perp.qty(25 / (await waitFreshFeed(conn, m, "er")).price);

async function main() {
  const start = await connection.getBalance(deployer.publicKey);
  log(`# Fast ER + Private TEE open/close (SOL + ${OTHER.symbol}) — ${new Date().toISOString()}`);
  log(`program ${perp.PROGRAM_ID.toBase58()} | trader ${trader.publicKey.toBase58()}`);
  if ((await connection.getBalance(trader.publicKey)) < 0.03 * LAMPORTS_PER_SOL) await send("fund test trader 0.04 SOL", [fund(trader.publicKey, 0.04)], deployer);
  const tPda = perp.traderPda(trader.publicKey), lPda = perp.erLedgerPda(trader.publicKey);
  const resumeTee = process.env.RESUME_TEE === "1";
  if (!resumeTee && (await connection.getAccountInfo(tPda))?.owner.equals(DELEGATION_PROGRAM_ID)) fail("trader still delegated");
  if (!(await perp.fetchErLedger(program, trader.publicKey))) await send("init ErLedger", [ix.initErLedger(trader.publicKey)], trader);

  // ---------------------------------------------------------------- Fast ER
  if (!resumeTee) {
  log("\n## Fast ER (MagicBlock devnet-as), MagicBlock Lazer prices");
  const ids = [new BN(ER_SLOT_IDS[2]), new BN(ER_SLOT_IDS[3])];
  const pdas = ids.map((id) => perp.positionPda(trader.publicKey, id));
  const init = (await connection.getMultipleAccountsInfo(pdas)).flatMap((a, i) => (a ? [] : [ix.initPositionSlot(trader.publicKey, ids[i])]));
  if (init.length) await send("init 2 Fast ER slots", init, trader);
  await send("delegate Trader + ErLedger + 2 slots to Fast ER", [
    ix.delegateAccount(trader.publicKey, 0, tPda, ER_VALIDATOR),
    ix.delegateAccount(trader.publicKey, 1, lPda, ER_VALIDATOR),
    ...ids.map((id, i) => ix.delegateAccount(trader.publicKey, 2, pdas[i], ER_VALIDATOR, id)),
  ], trader);
  for (const a of [tPda, lPda, ...pdas]) if (!(await waitForOwner(connection, a, DELEGATION_PROGRAM_ID, 30_000))) fail(`delegation timeout ${a.toBase58()}`);
  await sleep(1500);
  const refs = [SOL, OTHER].map((m, i) => ({ address: pdas[i].toBase58(), market: m.address }));
  for (const [i, m] of [SOL, OTHER].entries()) {
    await sendEr(`open ${m.symbol} LONG ~$25`, [ix.erOpen(trader.publicKey, trader.publicKey, m, { id: ids[i], long: true, size: await sizeFor(erConn, m), margin: perp.usd(10) }, false)], [trader]);
    await sendEr(`close ${m.symbol}`, [ix.erClose(trader.publicKey, trader.publicKey, refs[i], false)], [trader]);
  }
  await sendEr("commit_er + undelegate (back to Solana)", [ix.commitEr(trader.publicKey, trader.publicKey, refs, true)], [trader]);
  for (const a of [tPda, lPda, ...pdas]) if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 60_000))) fail(`undelegation timeout ${a.toBase58()}`);
  const ledger = await perp.fetchErLedger(program, trader.publicKey);
  if (ledger?.deltas.length) await send("settle_er_market after Fast ER", ledger.deltas.map((d) => ix.settleErMarket(trader.publicKey, d.market)), deployer);
  }
  let ledger2;

  // ---------------------------------------------------------------- Private TEE
  log("\n## Private TEE (MagicBlock devnet-tee), MagicBlock Lazer prices");
  const secret = slotSecretFromSignature(nacl.sign.detached(new TextEncoder().encode(SLOT_SECRET_MESSAGE), trader.secretKey));
  const slots = privateSlots(trader.publicKey, secret, 2);
  const missing = [];
  for (const s of slots) if (!(await connection.getAccountInfo(s.address))) missing.push(s);
  if (missing.length) await send("init_private_slot ×2", missing.map((s) => px.initPrivateSlot(trader.publicKey, s.seed)), trader);
  if (!resumeTee) await send("delegate Trader + ErLedger to TEE", [px.delegatePrivateAccount(trader.publicKey, 0), px.delegatePrivateAccount(trader.publicKey, 1)], trader);
  if (!resumeTee) await send("delegate private slots to TEE", slots.map((s) => px.delegatePrivateSlot(trader.publicKey, s.seed)), trader);
  const O = await teeFor(trader);
  const targets = [tPda, lPda, ...slots.map((s) => s.address)];
  for (const a of targets) if (!(await waitVisible(O.url, a))) fail(`${a.toBase58()} not visible on TEE`);
  await teeSend(O.conn, "claim 2 slots + er_set_privacy (viewers=[])", [
    ...slots.map((s) => px.claimSlot(trader.publicKey, trader.publicKey, s)),
    px.setPrivacy(trader.publicKey, trader.publicKey, targets, [], false),
  ], [trader], [], log);
  const prefs = [SOL, OTHER].map((m, i) => ({ address: slots[i].address.toBase58(), market: m.address }));
  for (const [i, m] of [SOL, OTHER].entries()) {
    const o = await teeSend(O.conn, `private open ${m.symbol} LONG ~$25`, [erOpenPrivate(program, trader.publicKey, trader.publicKey, m, slots[i].address, { long: true, size: await sizeFor(O.conn, m), margin: perp.usd(10) })], [trader], [], log);
    log(`  ${teeExplorerTx(o)}`);
    const c = await teeSend(O.conn, `private close ${m.symbol}`, [ix.erClose(trader.publicKey, trader.publicKey, prefs[i])], [trader], [], log);
    log(`  ${teeExplorerTx(c)}`);
  }
  const exit = await teeSend(O.conn, "exit TEE (commit_er undelegate)", [ix.commitEr(trader.publicKey, trader.publicKey, prefs, true)], [trader], [], log);
  log(`  ${teeExplorerTx(exit)}`);
  for (const a of targets) if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 60_000))) fail(`TEE undelegation timeout ${a.toBase58()}`);
  ledger2 = await perp.fetchErLedger(program, trader.publicKey);
  if (ledger2?.deltas.length) await send("settle_er_market after TEE", ledger2.deltas.map((d) => ix.settleErMarket(trader.publicKey, d.market)), deployer);

  const end = await connection.getBalance(deployer.publicKey);
  log(`\nDeployer SOL ${(start / 1e9).toFixed(6)} -> ${(end / 1e9).toFixed(6)}`);
  log(`PASS — Fast ER and Private TEE open+close on SOL and ${OTHER.symbol} with trustless Lazer prices`);
}
main().then(() => process.exit(0), (e) => { log("FATAL:", e instanceof Error ? e.stack ?? e.message : String(e)); process.exit(1); });
