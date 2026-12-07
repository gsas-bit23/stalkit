/** Devnet end-to-end proof of trustless prices + permissionless liquidations across all 3 venues:
 *  (a) Standard (Solana L1) open/close using Pyth receiver PriceUpdateV2 (SOL shard-0).
 *  (b) Fast ER (devnet-as) and Private TEE (devnet-tee) open/close using MagicBlock Lazer (PriCems…).
 *  (c) On-chain MUST-FAIL txs for a stale price (StalePrice) and a wrong-feed account (WrongFeed), with error codes.
 *  (d) Third-party wallet (fresh keypair in secrets/, mode 600, never printed) liquidating an unhealthy position
 *      and receiving the liquidation fee into its own Trader collateral (L1 + TEE).
 *  (e) Blind er_liquidate by that non-member on a private TEE position: rejected while healthy (NotLiquidatable),
 *      succeeding when unhealthy (PRIVTEST SignedDemo, labeled honestly), plus is_liquidatable visibility check.
 *
 *  pnpm tsx scripts/e2e-trustless.ts   Log: /workspace/solperp-notes/privacy-full/e2e-trustless.log */
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { BN } from "@coral-xyz/anchor";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, type TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { confirmErFast, DELEGATION_PROGRAM_ID, ER_RPC_URL, ER_SLOT_IDS, ER_VALIDATOR, ER_WS_URL, erExplorerTx, waitForOwner } from "../lib/er";
import * as perp from "../lib/perp";
import { pythFeedAccount, waitFreshFeed } from "../lib/price-feeds";
import { erOpenPrivate, privacyInstructions, privateSlots, SLOT_SECRET_MESSAGE, slotSecretFromSignature } from "../lib/privacy/program";
import { TEE_VALIDATOR } from "../lib/private-er";
import { connection, deployer, fund, ix, loadKey, program, reserveEr, send, sendPricedL1 } from "./lib";
import { explorerL1, logger, readPosition, signTestPrice, teeExplorerTx, teeFor, teeSend, testMarketInfo, TEST_FEED, waitVisible } from "./private-lib";

const NOTES = process.env.NOTES || "../solperp-notes";
const log = logger(process.env.OUT || `${NOTES}/privacy-full/e2e-trustless.log`);
const erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
const px = privacyInstructions(program);

function loadOrCreateSecret(name: string): Keypair {
  const path = `${NOTES}/secrets/${name}.json`;
  if (existsSync(path)) return loadKey(path);
  const kp = Keypair.generate();
  writeFileSync(path, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
  chmodSync(path, 0o600);
  return kp;
}

const trader = loadKey(`${NOTES}/secrets/privacy-e2e-owner.json`);
const agent = loadKey(`${NOTES}/secrets/privacy-e2e-agent.json`);
const backup = loadKey(`${NOTES}/secrets/e2e-backup.json`);
const oracleSigner = loadKey(`${NOTES}/secrets/oracle-signer.json`);
// Fresh third-party liquidator: NOT owner, NOT backup, NOT keeper, NOT a TEE permission member.
const liquidator = loadOrCreateSecret("trustless-liquidator");

const SOL = perp.MARKETS.find((m) => m.symbol === "SOL")!;
const BTC = perp.MARKETS.find((m) => m.symbol === "BTC")!;
const ORE = perp.MARKETS.find((m) => m.symbol === "ORE")!;
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fail = (m: string): never => { throw new Error(m); };

async function getSignedDemoMarket(): Promise<perp.Market> {
  const { marketCount } = await program.account.protocol.fetch(perp.PROTOCOL);
  for (let i = perp.MARKETS.length; i < marketCount; i++) {
    const m = await program.account.market.fetchNullable(perp.marketPda(i));
    if (m && m.oracleCfg.kind === 1 && Buffer.from(m.params.feedId).toString("hex") === TEST_FEED) {
      const out = { ...testMarketInfo(i), address: perp.marketPda(i).toBase58() };
      perp.registerMarket(out.address, out);
      return out;
    }
  }
  throw new Error("SignedDemo PRIVTEST market not found on devnet (run scripts/configure-oracles.ts first)");
}

/** Sends a tx with skipPreflight=true expecting an on-chain error, and returns { sig, errLine }. */
async function sendExpectFailL1(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...all);
  tx.sign(...signers);
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  // web3.js sometimes rejects with the transaction's own error instead of returning it.
  const err = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed")
    .then((c) => c.value.err, (e) => (e && typeof e === "object" && "InstructionError" in e ? e : Promise.reject(e)));
  if (!err) fail(`${label}: UNEXPECTEDLY SUCCEEDED (${sig})`);
  // The RPC can confirm a transaction a moment before it serves it, so wait for the logs.
  let res = null;
  for (let i = 0; i < 10; i++) {
    res = await connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (res?.meta?.logMessages) break;
    await sleep(1000);
  }
  const errLine = (res?.meta?.logMessages ?? []).find((l) => /Error Code:/.test(l)) ?? JSON.stringify(err);
  log(`✓ [L1 MUST-FAIL] ${label}: ${errLine}`);
  log(`  ${explorerL1(sig)}`);
  return { sig, errLine };
}

async function sendEr(conn: Connection, label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], signers: Keypair[], prices: TransactionInstruction[] = []) {
  const all = await Promise.all(ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...prices, ...all);
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  await confirmErFast(conn, sig, 30_000);
  const ms = Math.round(performance.now() - t0);
  log(`✓ [ER ${ms}ms] ${label}: ${erExplorerTx(sig)}`);
  return sig;
}

async function main() {
  const startSol = await connection.getBalance(deployer.publicKey);
  log(`# Stalkit trustless prices + permissionless liquidations e2e (devnet) — ${new Date().toISOString()}`);
  log(`program ${perp.PROGRAM_ID.toBase58()} | trader ${trader.publicKey.toBase58()} | 3rd-party liquidator ${liquidator.publicKey.toBase58()}`);

  // Fund wallets if low
  const fundIxs: TransactionInstruction[] = [];
  for (const [k, sol] of [[trader, 0.04], [agent, 0.02], [liquidator, 0.025]] as [Keypair, number][]) {
    if ((await connection.getBalance(k.publicKey)) < sol * 0.5 * LAMPORTS_PER_SOL) fundIxs.push(fund(k.publicKey, sol));
  }
  if (fundIxs.length) await send("fund wallets", fundIxs, deployer);

  const testM = await getSignedDemoMarket();
  log(`SignedDemo market: PRIVTEST index ${testM.index} (${testM.address})`);

  // Ensure trader + liquidator accounts exist on L1 and are undelegated
  const tPda = perp.traderPda(trader.publicKey);
  const lPda = perp.erLedgerPda(trader.publicKey);
  const liqTraderPda = perp.traderPda(liquidator.publicKey);
  if ((await connection.getAccountInfo(tPda))?.owner.equals(DELEGATION_PROGRAM_ID)) {
    fail("trader is still delegated from a previous run; undelegate first");
  }
  const t = await perp.fetchTrader(program, trader.publicKey);
  const setup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!t) setup.push(ix.initTrader(trader.publicKey, trader.publicKey));
  if (!t || t.collateral < 300) setup.push(ix.createTokenAccount(trader.publicKey), ix.faucet(trader.publicKey), ix.deposit(trader.publicKey, perp.usd(1000)));
  if (!(await perp.fetchErLedger(program, trader.publicKey))) setup.push(ix.initErLedger(trader.publicKey));
  if (!t?.backup) setup.push(ix.setBackup(trader.publicKey, backup.publicKey));
  if (setup.length) await send("trader L1 setup", setup, trader);

  const liqLedgerPda = perp.erLedgerPda(liquidator.publicKey);
  const liqT = await connection.getAccountInfo(liqTraderPda);
  if (liqT?.owner.equals(DELEGATION_PROGRAM_ID)) fail("liquidator Trader is still delegated; undelegate first");
  const liqSetup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!liqT) liqSetup.push(ix.initTrader(liquidator.publicKey, liquidator.publicKey));
  if (!(await connection.getAccountInfo(liqLedgerPda))) liqSetup.push(ix.initErLedger(liquidator.publicKey));
  if (liqSetup.length) await send("3rd-party liquidator: init Trader + ErLedger on L1", liqSetup, liquidator);

  // =========================================================================
  // (a) Standard (Solana L1) open + close with Pyth receiver PriceUpdateV2
  // =========================================================================
  log("\n## (a) Standard (Solana L1) open/close with Pyth receiver PriceUpdateV2 (SOL, push or posted)");
  const l1PosId = new BN(Date.now());
  const l1PosPda = perp.positionPda(trader.publicKey, l1PosId);
  const l1Ref = { address: l1PosPda.toBase58(), market: SOL.address };
  const l1OpenSig = await sendPricedL1("L1 open SOL LONG (Pyth receiver, NO signed price)", SOL, [
    ix.open(trader.publicKey, SOL, { id: l1PosId, long: true, size: perp.qty(0.25), margin: perp.usd(10) }),
  ], trader);
  log(`✓ [L1] open SOL LONG: ${explorerL1(l1OpenSig)}`);
  const l1CloseSig = await sendPricedL1("L1 close SOL LONG (Pyth receiver, NO signed price)", SOL, [
    ix.close(trader.publicKey, l1Ref),
  ], trader);
  log(`✓ [L1] close SOL LONG: ${explorerL1(l1CloseSig)}`);

  // =========================================================================
  // (c) MUST-FAIL on-chain checks: StalePrice and WrongFeed
  // =========================================================================
  log("\n## (c) On-chain MUST-FAIL oracle checks (StalePrice + WrongFeed)");
  const badId1 = new BN(Date.now() + 1);
  const staleRes = await sendExpectFailL1("open ORE with stale Pyth shard-0 account", [
    ix.open(trader.publicKey, ORE, { id: badId1, long: true, size: perp.qty(0.1), margin: perp.usd(10) }),
  ], trader);
  if (!staleRes.errLine.includes("StalePrice")) fail(`expected StalePrice, got ${staleRes.errLine}`);

  const badId2 = new BN(Date.now() + 2);
  const wrongFeedIx = await program.methods
    .openPosition(badId2, true, perp.qty(0.25), perp.usd(10), new BN(0))
    .accountsPartial({
      owner: trader.publicKey,
      trader: tPda,
      position: perp.positionPda(trader.publicKey, badId2),
      market: new PublicKey(SOL.address),
      oracle: perp.ORACLE,
      instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
      priceFeed: pythFeedAccount(BTC.feedId), // WRONG: BTC feed passed for SOL market
    })
    .instruction();
  const wrongRes = await sendExpectFailL1("open SOL with BTC Pyth feed account (wrong feed)", [wrongFeedIx], trader);
  if (!wrongRes.errLine.includes("WrongFeed")) fail(`expected WrongFeed, got ${wrongRes.errLine}`);

  // =========================================================================
  // (d1) Third-party permissionless liquidation on L1 (PRIVTEST SignedDemo)
  // =========================================================================
  log("\n## (d1) Third-party permissionless liquidation on L1 (PRIVTEST SignedDemo, labeled honestly)");
  const demoId = new BN(Date.now() + 3);
  const demoPda = perp.positionPda(trader.publicKey, demoId);
  const demoRef = { address: demoPda.toBase58(), market: testM.address };
  const l1DemoOpenSig = await send("L1 open PRIVTEST LONG 10 @ 100, margin 110 (9.1x, SignedDemo)", [
    signTestPrice(oracleSigner, testM.address, 100, now() - 2),
    ix.open(trader.publicKey, testM, { id: demoId, long: true, size: perp.qty(10), margin: perp.usd(110) }),
  ], trader);
  log(`✓ [L1] open PRIVTEST: ${explorerL1(l1DemoOpenSig)}`);

  const liqBalBeforeL1 = (await perp.fetchTrader(program, liquidator.publicKey))?.collateral ?? 0;
  const l1LiqSig = await send("L1 3rd-party liquidator liquidates PRIVTEST @ 90", [
    signTestPrice(oracleSigner, testM.address, 90, now() - 2),
    ix.liquidate(liquidator.publicKey, demoRef, trader.publicKey),
  ], liquidator);
  log(`✓ [L1] 3rd-party liquidate: ${explorerL1(l1LiqSig)}`);
  const liqBalAfterL1 = (await perp.fetchTrader(program, liquidator.publicKey))?.collateral ?? 0;
  log(`3rd-party liquidator Trader collateral on L1: ${liqBalBeforeL1} -> ${liqBalAfterL1} mUSDC (+${(liqBalAfterL1 - liqBalBeforeL1).toFixed(4)})`);
  if (liqBalAfterL1 <= liqBalBeforeL1) fail("3rd-party liquidator did not receive liquidation fee on L1");

  // =========================================================================
  // (b1) Fast ER (devnet-as) open + close with MagicBlock Lazer
  // =========================================================================
  log("\n## (b1) Fast ER (devnet-as) open/close with MagicBlock Lazer (PriCems…)");
  const erSlot = new BN(ER_SLOT_IDS[1]);
  const erSlotPda = perp.positionPda(trader.publicKey, erSlot);
  if (!(await connection.getAccountInfo(erSlotPda))) {
    await send("L1 init Fast ER slot", [ix.initPositionSlot(trader.publicKey, erSlot)], trader);
  }
  await reserveEr(trader, [SOL], 200); // ER opens are bounded by the session's reservation
  const delFastSig = await send("L1 delegate Trader + ErLedger + slot to Fast ER (devnet-as)", [
    ix.delegateAccount(trader.publicKey, 0, tPda, ER_VALIDATOR),
    ix.delegateAccount(trader.publicKey, 1, lPda, ER_VALIDATOR),
    ix.delegateAccount(trader.publicKey, 2, erSlotPda, ER_VALIDATOR, erSlot),
  ], trader);
  log(`✓ [L1] delegate to Fast ER: ${explorerL1(delFastSig)}`);
  for (const a of [tPda, lPda, erSlotPda]) {
    if (!(await waitForOwner(connection, a, DELEGATION_PROGRAM_ID, 30_000))) fail(`Fast ER delegation timeout for ${a.toBase58()}`);
  }
  await sleep(1500);

  const fastFeed = await waitFreshFeed(erConn, SOL, "er");
  log(`SOL Fast ER feed ${fastFeed.account}: price=$${fastFeed.price.toFixed(4)}, age=${fastFeed.age}s, source=${fastFeed.source}`);
  const erRef = { address: erSlotPda.toBase58(), market: SOL.address };
  const fastOpenSig = await sendEr(erConn, "Fast ER open SOL LONG (MagicBlock Lazer, NO signed price)", [
    ix.erOpen(trader.publicKey, trader.publicKey, SOL, { id: erSlot, long: true, size: perp.qty(0.25), margin: perp.usd(10) }, false),
  ], [trader]);
  const fastCloseSig = await sendEr(erConn, "Fast ER close SOL LONG (MagicBlock Lazer, NO signed price)", [
    ix.erClose(trader.publicKey, trader.publicKey, erRef, false),
  ], [trader]);
  const fastExitSig = await sendEr(erConn, "Fast ER commit_er (undelegate)", [
    ix.commitEr(trader.publicKey, trader.publicKey, [erRef], true),
  ], [trader]);
  for (const a of [tPda, lPda, erSlotPda]) {
    if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 45_000))) fail(`Fast ER undelegation timeout for ${a.toBase58()}`);
  }
  const fastLedger = await perp.fetchErLedger(program, trader.publicKey);
  if (fastLedger?.deltas.length) {
    await send("L1 settle_er_market after Fast ER", fastLedger.deltas.map((d) => ix.settleErMarket(trader.publicKey, d.market)), deployer);
  }
  log(`Fast ER open=${fastOpenSig} close=${fastCloseSig} exit=${fastExitSig}`);

  // =========================================================================
  // (b2) + (d2) + (e) Private TEE (devnet-tee): Lazer open/close, blind
  //     non-member er_liquidate (healthy=fail, unhealthy=success+fee),
  //     and non-member is_liquidatable visibility check.
  // =========================================================================
  log("\n## (b2) + (d2) + (e) Private TEE (devnet-tee): Lazer open/close + blind non-member er_liquidate + is_liquidatable");
  const secret = slotSecretFromSignature(nacl.sign.detached(new TextEncoder().encode(SLOT_SECRET_MESSAGE), trader.secretKey));
  const slots = privateSlots(trader.publicKey, secret, 2);
  const missingSlots = [];
  for (const s of slots) if (!(await connection.getAccountInfo(s.address))) missingSlots.push(s);
  if (missingSlots.length) await send("session key: init_private_slot", missingSlots.map((s) => px.initPrivateSlot(agent.publicKey, s.seed)), agent);

  await reserveEr(trader, [SOL, testM], 1200); // PRIVTEST opens 10 @ 100
  await send("trader: delegate Trader + ErLedger to TEE", [
    px.delegatePrivateAccount(trader.publicKey, 0),
    px.delegatePrivateAccount(trader.publicKey, 1),
  ], trader);
  await send("session key: delegate private slots to TEE", slots.map((s) => px.delegatePrivateSlot(agent.publicKey, s.seed)), agent);
  // Delegate 3rd-party liquidator's Trader + ErLedger to TEE so er_liquidate can credit its fee and exit cleanly
  const liqDelSig = await send("3rd-party liquidator: delegate Trader + ErLedger to TEE", [
    ix.delegateAccount(liquidator.publicKey, 0, liqTraderPda, TEE_VALIDATOR),
    ix.delegateAccount(liquidator.publicKey, 1, liqLedgerPda, TEE_VALIDATOR),
  ], liquidator);
  log(`✓ [L1] 3rd-party liquidator delegate Trader+ErLedger to TEE: ${explorerL1(liqDelSig)}`);

  const [O, L] = [await teeFor(trader), await teeFor(liquidator)];
  const targets = [tPda, lPda, ...slots.map((s) => s.address)];
  for (const a of targets) if (!(await waitVisible(O.url, a))) fail(`${a.toBase58()} not visible on TEE`);
  for (const a of [liqTraderPda, liqLedgerPda]) if (!(await waitVisible(L.url, a))) fail(`liquidator ${a.toBase58()} not visible on TEE`);

  await teeSend(O.conn, "trader: claim 2 slots + er_set_privacy (viewers=[])", [
    px.claimSlot(trader.publicKey, trader.publicKey, slots[0]),
    px.claimSlot(trader.publicKey, trader.publicKey, slots[1]),
    px.setPrivacy(trader.publicKey, trader.publicKey, targets, [], true),
  ], [trader], [], log);

  // (b2) Open & close SOL on TEE with MagicBlock Lazer
  const teeFeed = await waitFreshFeed(O.conn, SOL, "er");
  log(`SOL TEE feed ${teeFeed.account}: price=$${teeFeed.price.toFixed(4)}, age=${teeFeed.age}s, source=${teeFeed.source}`);
  const teeOpenSolSig = await teeSend(O.conn, "TEE open SOL LONG (MagicBlock Lazer, NO signed price)", [
    erOpenPrivate(program, trader.publicKey, trader.publicKey, SOL, slots[0].address, { long: true, size: perp.qty(0.25), margin: perp.usd(10) }),
  ], [trader], [], log);
  log(`  ${teeExplorerTx(teeOpenSolSig)}`);
  await sleep(1500);

  // Verify non-member CANNOT read slot 0
  const nonMemberRead = await readPosition(L.url, slots[0].address);
  log(`Non-member 3rd-party liquidator reads slot 0 on TEE: ${nonMemberRead.summary}`);
  if (nonMemberRead.visible) fail("PRIVACY FAILURE: non-member liquidator could read private slot 0!");

  // (e1) Blind er_liquidate on HEALTHY SOL position by non-member -> MUST FAIL with NotLiquidatable
  const healthyBlindErr = await teeSend(L.conn, "non-member blind er_liquidate on healthy SOL slot (MUST FAIL)", [
    px.erLiquidate(liquidator.publicKey, trader.publicKey, { address: slots[0].address.toBase58(), market: SOL.address }),
  ], [liquidator], [], log).then(() => "ACCEPTED (bad)", (e: Error) => e.message);
  log(`Blind er_liquidate while healthy: ${healthyBlindErr}`);
  if (!/NotLiquidatable|0x177c|6012|failed/.test(healthyBlindErr)) fail(`unexpected healthy blind liquidate result: ${healthyBlindErr}`);

  // Close SOL slot 0 cleanly
  const teeCloseSolSig = await teeSend(O.conn, "TEE close SOL LONG (MagicBlock Lazer, NO signed price)", [
    ix.erClose(trader.publicKey, trader.publicKey, { address: slots[0].address.toBase58(), market: SOL.address }),
  ], [trader], [], log);
  log(`  ${teeExplorerTx(teeCloseSolSig)}`);

  // (e2) Open PRIVTEST (SignedDemo) in slot 1, check is_liquidatable as non-member, then blind er_liquidate when unhealthy
  const teeDemoOpenSig = await teeSend(O.conn, "TEE open PRIVTEST LONG 10 @ 100, margin 110 (9.1x, SignedDemo)", [
    erOpenPrivate(program, trader.publicKey, trader.publicKey, testM, slots[1].address, { long: true, size: perp.qty(10), margin: perp.usd(110) }),
  ], [trader], [signTestPrice(oracleSigner, testM.address, 100, now() - 2)], log);
  log(`  ${teeExplorerTx(teeDemoOpenSig)}`);

  // Check is_liquidatable as non-member (via simulateTransaction AND real tx) at crashed price 90
  const isLiqRef = { address: slots[1].address.toBase58(), market: testM.address };
  const crashedIx = signTestPrice(oracleSigner, testM.address, 90, now() - 2);
  const isLiqIx = await px.isLiquidatable(isLiqRef, "er");
  const { blockhash: bhSim } = await L.conn.getLatestBlockhash("confirmed");
  const simTx = new Transaction({ feePayer: liquidator.publicKey, recentBlockhash: bhSim }).add(crashedIx, isLiqIx);
  simTx.sign(liquidator);
  const simRes = await L.conn.simulateTransaction(simTx);
  log(`is_liquidatable (non-member simulateTransaction on TEE): err=${JSON.stringify(simRes.value.err)}, returnData=${JSON.stringify(simRes.value.returnData)}, logs=${simRes.value.logs?.length ?? 0}`);
  const isLiqSig = await teeSend(L.conn, "non-member calls is_liquidatable on TEE", [isLiqIx], [liquidator], [crashedIx], log);
  const isLiqTx = await L.conn.getTransaction(isLiqSig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const retData = (isLiqTx?.meta as any)?.returnData ?? null;
  log(`is_liquidatable (non-member getTransaction on TEE): returnData=${JSON.stringify(retData)}, logs=${isLiqTx?.meta?.logMessages?.length ?? 0}, explorer=${teeExplorerTx(isLiqSig)}`);

  // Read liquidator Trader collateral on TEE before blind liquidation
  const liqBeforeTeeRaw = await L.conn.getAccountInfo(liqTraderPda, "confirmed");
  const liqBeforeTee = liqBeforeTeeRaw ? program.coder.accounts.decode("trader", liqBeforeTeeRaw.data).collateral.toNumber() / 1e6 : 0;

  // Blind er_liquidate by non-member on unhealthy PRIVTEST slot 1 -> MUST SUCCEED and credit fee to liquidator's Trader
  const blindLiqSig = await teeSend(L.conn, "non-member blind er_liquidate on unhealthy PRIVTEST slot (SignedDemo)", [
    px.erLiquidate(liquidator.publicKey, trader.publicKey, isLiqRef),
  ], [liquidator], [signTestPrice(oracleSigner, testM.address, 90, now() - 2)], log);
  log(`✓ [TEE] non-member blind er_liquidate SUCCEEDED: ${teeExplorerTx(blindLiqSig)}`);

  const liqAfterTeeRaw = await L.conn.getAccountInfo(liqTraderPda, "confirmed");
  const liqAfterTee = liqAfterTeeRaw ? program.coder.accounts.decode("trader", liqAfterTeeRaw.data).collateral.toNumber() / 1e6 : 0;
  log(`3rd-party non-member liquidator Trader collateral on TEE: ${liqBeforeTee} -> ${liqAfterTee} mUSDC (+${(liqAfterTee - liqBeforeTee).toFixed(4)})`);
  if (liqAfterTee <= liqBeforeTee) fail("non-member liquidator did not receive liquidation fee on TEE!");

  // Clean up: undelegate trader + slots + liquidator Trader back to L1
  const teeExitSig = await teeSend(O.conn, "trader: exit TEE (commit_er undelegate)", [
    ix.commitEr(trader.publicKey, trader.publicKey, [{ address: slots[0].address.toBase58(), market: SOL.address }, { address: slots[1].address.toBase58(), market: testM.address }], true),
  ], [trader], [], log);
  log(`  ${teeExplorerTx(teeExitSig)}`);
  const liqExitSig = await teeSend(L.conn, "3rd-party liquidator: exit TEE (commit_er undelegate)", [
    ix.commitEr(liquidator.publicKey, liquidator.publicKey, [], true),
  ], [liquidator], [], log);
  log(`  ${teeExplorerTx(liqExitSig)}`);
  for (const a of [...targets, liqTraderPda, liqLedgerPda]) {
    if (!(await waitForOwner(connection, a, perp.PROGRAM_ID, 60_000))) fail(`TEE undelegation timeout for ${a.toBase58()}`);
  }
  const liqFinalL1 = (await perp.fetchTrader(program, liquidator.publicKey))?.collateral ?? 0;
  log(`3rd-party liquidator Trader collateral back on L1: ${liqFinalL1} mUSDC`);
  const teeLedger = await perp.fetchErLedger(program, trader.publicKey);
  if (teeLedger?.deltas.length) {
    await send("L1 settle_er_market after TEE", teeLedger.deltas.map((d) => ix.settleErMarket(trader.publicKey, d.market)), deployer);
  }

  const endSol = await connection.getBalance(deployer.publicKey);
  log(`\nDeployer SOL: ${(startSol / 1e9).toFixed(6)} -> ${(endSol / 1e9).toFixed(6)} (spent ${((startSol - endSol) / 1e9).toFixed(6)})`);
  log("PASS — trustless prices + permissionless liquidations verified end-to-end across L1, Fast ER, and Private TEE");
}

main().then(() => process.exit(0), (e) => { log("FATAL:", e instanceof Error ? e.stack ?? e.message : String(e)); process.exit(1); });
