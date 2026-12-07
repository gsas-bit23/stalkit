/** Milestone 1 + Transfer + L1 Deposit/Withdraw live devnet verification for MagicBlock ER.
 *  Reuses saved test keys in ../solperp-notes/secrets/ (never logs or commits secrets).
 *  Usage: pnpm tsx scripts/e2e-er.ts */
import { writeFileSync } from "node:fs";
import BN from "bn.js";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { confirmErFast, DELEGATION_PROGRAM_ID, ER_RPC_URL, ER_SLOT_IDS, ER_VALIDATOR, ER_WS_URL, erExplorerTx, waitForOwner } from "../lib/er";
import { freshPrice, priceInstruction } from "../lib/oracle";
import * as perp from "../lib/perp";
import { connection, deployer, fund, loadKey, program, reserveEr, send } from "./lib";

const APP = process.env.APP_URL || "https://stalkit.vercel.app";
const erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
const erProgram = perp.getProgram(erConn);
const ix = perp.instructions(program);

const owner = loadKey("../solperp-notes/secrets/ui-burner.json");
const receiver = loadKey("../solperp-notes/secrets/e2e-backup.json");
const delegate = Keypair.generate(); // ephemeral session key (0 base fee in ER!)

const lines: string[] = [];
const log = (s: string) => { console.log(s); lines.push(s); };

async function sendErTx(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], signers: Keypair[], pricedSymbols: string[] = []) {
  const all = await Promise.all(ixs);
  const priceIxs = [];
  for (const sym of pricedSymbols) {
    const signed = await freshPrice(sym, { base: APP });
    priceIxs.push(priceInstruction(signed));
  }
  const latest = await erConn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
    .add(...priceIxs, ...all);
  tx.sign(...signers);
  const t0 = performance.now();
  const sig = await erConn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 });
  await confirmErFast(erConn, sig);
  const ms = Math.round(performance.now() - t0);
  log(`✓ [ER ${ms}ms] ${label}: ${erExplorerTx(sig)}`);
  return { sig, ms };
}

async function main() {
  log(`=== Stalkit MagicBlock ER E2E (Milestone 1 + Transfers) ===`);
  log(`Owner: ${owner.publicKey.toBase58()} | Session delegate: ${delegate.publicKey.toBase58()}`);
  log(`ER RPC: ${ER_RPC_URL} | Validator: ${ER_VALIDATOR.toBase58()}`);

  if ((await connection.getBalance(owner.publicKey)) < 0.03 * LAMPORTS_PER_SOL) {
    await send("fund owner", [fund(owner.publicKey, 0.04)], deployer);
  }

  const slot1 = new BN(ER_SLOT_IDS[0]);
  const slot2 = new BN(ER_SLOT_IDS[1]);
  const slot1Pda = perp.positionPda(owner.publicKey, slot1);
  const slot2Pda = perp.positionPda(owner.publicKey, slot2);
  const tPda = perp.traderPda(owner.publicKey);
  const lPda = perp.erLedgerPda(owner.publicKey);

  // 1. Ensure L1 setup: trader, er_ledger, 2 position slots, and agent session approval
  const infos = await connection.getMultipleAccountsInfo([tPda, lPda, slot1Pda, slot2Pda], "confirmed");
  const initIxs: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!infos[0]) initIxs.push(ix.initTrader(owner.publicKey, owner.publicKey));
  // The ER reservation below is limited by free collateral x max leverage.
  const t = infos[0] && !infos[0].owner.equals(DELEGATION_PROGRAM_ID) ? await perp.fetchTrader(program, owner.publicKey) : null;
  if (!infos[0] || (t && t.collateral < 200)) {
    initIxs.push(ix.createTokenAccount(owner.publicKey), ix.faucet(owner.publicKey), ix.deposit(owner.publicKey, perp.usd(1000)));
  }
  if (!infos[1]) initIxs.push(ix.initErLedger(owner.publicKey));
  if (!infos[2]) initIxs.push(ix.initPositionSlot(owner.publicKey, slot1));
  if (!infos[3]) initIxs.push(ix.initPositionSlot(owner.publicKey, slot2));
  initIxs.push(ix.approveAgent(owner.publicKey, delegate.publicKey, Math.floor(Date.now() / 1000) + 3600, perp.usd(500)));
  const setupSig = await send("L1 setup (er_ledger + slots + approve_agent)", initIxs, owner);
  log(`✓ [L1] setup: https://explorer.solana.com/tx/${setupSig}?cluster=devnet`);

  // 2. Reserve BTC + ETH capacity for the session (ER trades are bounded by it), then delegate Trader,
  //    ErLedger, and 2 Position slots to MagicBlock Asia ER
  if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID)) await reserveEr(owner, perp.MARKETS.filter((m) => m.symbol === "BTC" || m.symbol === "ETH"), 200);
  const refreshed = await connection.getMultipleAccountsInfo([tPda, lPda, slot1Pda, slot2Pda], "confirmed");
  const delIxs: Promise<TransactionInstruction>[] = [];
  if (!refreshed[0]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(owner.publicKey, 0, tPda, ER_VALIDATOR));
  if (!refreshed[1]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(owner.publicKey, 1, lPda, ER_VALIDATOR));
  if (!refreshed[2]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(owner.publicKey, 2, slot1Pda, ER_VALIDATOR, slot1));
  if (!refreshed[3]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(owner.publicKey, 2, slot2Pda, ER_VALIDATOR, slot2));
  if (delIxs.length > 0) {
    const delSig = await send("L1 delegate to Asia ER", delIxs, owner);
    log(`✓ [L1] delegate: https://explorer.solana.com/tx/${delSig}?cluster=devnet`);
    const ok = await waitForOwner(connection, tPda, DELEGATION_PROGRAM_ID, 25_000);
    if (!ok) throw new Error("Timed out waiting for Trader delegation");
  }

  // 3. Milestone 1: Trade in ER signed ONLY by the approved session key (delegate) — 0 owner sig!
  const btc = perp.MARKETS.find((m) => m.symbol === "BTC")!;
  const btcRef = { address: slot1Pda.toBase58(), market: btc.address };
  const btcPrice = await freshPrice("BTC", { base: APP });
  const pNum = Number(btcPrice.price) * 10 ** btcPrice.expo;
  const size = (10 * 2) / pNum;

  await sendErTx(
    "er_open_position (BTC long, signed ONLY by session key)",
    [ix.erOpen(delegate.publicKey, owner.publicKey, btc, { id: slot1, long: true, size: perp.qty(size), margin: perp.usd(10) }, true)],
    [delegate],
    ["BTC"],
  );
  await sendErTx(
    "agent_add_margin (+5 mUSDC in ER, session key only)",
    [ix.agentAddMargin(delegate.publicKey, owner.publicKey, btcRef, perp.usd(5))],
    [delegate],
  );
  await sendErTx(
    "agent_remove_margin (-5 mUSDC in ER, session key only)",
    [ix.agentRemoveMargin(delegate.publicKey, owner.publicKey, btcRef, perp.usd(5))],
    [delegate],
    ["BTC"],
  );
  await sendErTx(
    "er_reduce_position (close half of the BTC long in ER, session key only)",
    [ix.erReduce(delegate.publicKey, owner.publicKey, btcRef, perp.qty(size / 2), true)],
    [delegate],
    ["BTC"],
  );
  await sendErTx(
    "er_close_position (BTC long in ER, session key only)",
    [ix.erClose(delegate.publicKey, owner.publicKey, btcRef, true)],
    [delegate],
    ["BTC"],
  );

  // 4. Transfer propose + cancel in ER (owner only)
  const eth = perp.MARKETS.find((m) => m.symbol === "ETH")!;
  const ethRef = { address: slot2Pda.toBase58(), market: eth.address };
  const ethPrice = await freshPrice("ETH", { base: APP });
  const ethNum = Number(ethPrice.price) * 10 ** ethPrice.expo;
  await sendErTx(
    "er_open_position (ETH long, owner)",
    [ix.erOpen(owner.publicKey, owner.publicKey, eth, { id: slot2, long: true, size: perp.qty((10 * 2) / ethNum), margin: perp.usd(10) }, false)],
    [owner],
    ["ETH"],
  );
  await sendErTx(
    "propose_transfer in ER",
    [ix.proposeTransfer(owner.publicKey, ethRef, receiver.publicKey, "er")],
    [owner],
    ["ETH"],
  );
  await sendErTx(
    "cancel_transfer in ER",
    [ix.cancelTransfer(owner.publicKey, ethRef, owner.publicKey)],
    [owner],
  );
  await sendErTx(
    "er_close_position (ETH long, owner)",
    [ix.erClose(owner.publicKey, owner.publicKey, ethRef, false)],
    [owner],
    ["ETH"],
  );

  // 5. Commit snapshot to L1 while still delegated, then commit & undelegate to L1
  await sendErTx(
    "commit_er (snapshot to L1)",
    [ix.commitEr(owner.publicKey, owner.publicKey, [btcRef, ethRef], false, false)],
    [owner],
  );
  await sendErTx(
    "commit_er (undelegate to L1)",
    [ix.commitEr(owner.publicKey, owner.publicKey, [btcRef, ethRef], true, false)],
    [owner],
  );

  const returned = await waitForOwner(connection, tPda, perp.PROGRAM_ID, 30_000);
  if (!returned) throw new Error("Timed out waiting for Trader undelegation to L1");
  const l1Trader = await perp.fetchTrader(program, owner.publicKey);
  log(`✓ [L1] Trader returned to program ownership, collateral=${l1Trader?.collateral} mUSDC`);

  // 6. Settle ER market deltas into L1 Markets + revoke ephemeral agent
  const ledger = await perp.fetchErLedger(program, owner.publicKey);
  if (ledger && ledger.deltas.length > 0) {
    const settleSig = await send("L1 settle_er_market", ledger.deltas.map((d) => ix.settleErMarket(owner.publicKey, d.market)), owner);
    log(`✓ [L1] settle_er_market: https://explorer.solana.com/tx/${settleSig}?cluster=devnet`);
  }
  const revSig = await send("L1 revoke_agent", [ix.revokeAgent(owner.publicKey)], owner);
  log(`✓ [L1] revoke_agent: https://explorer.solana.com/tx/${revSig}?cluster=devnet`);

  const deployerSol = (await connection.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL;
  log(`Deployer SOL remaining: ${deployerSol.toFixed(6)} SOL`);
  writeFileSync("../solperp-notes/e2e-er.txt", lines.join("\n") + "\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
