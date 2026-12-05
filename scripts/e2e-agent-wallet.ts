/**
 * Live devnet end-to-end verification for Hyperliquid-style agent wallet / session key:
 * 1. Owner approves a session key once (single owner tx).
 * 2. Session key opens a position, adds margin, removes margin, and closes — zero owner signatures.
 * 3. Session key attempts withdraw, proposeTransfer, acceptTransfer, setBackup — each fails on-chain.
 * 4. Owner revokes session key — subsequent delegate open fails on-chain.
 *
 * Run: pnpm tsx scripts/e2e-agent-wallet.ts
 */
import { BN } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { priorityFee } from "../lib/fees";
import { fetchAgentSession, fetchTrader, positionPda, PROTOCOL, AUTHORITY, VAULT, ORACLE, traderPda, tokenAccount, qty, usd } from "../lib/perp";
import { APP_URL, connection, deployer, fund, ix, loadKey, market, price, program, send } from "./lib";

const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

async function sendExpectFail(label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], ...signers: Keypair[]) {
  const all = await Promise.all(ixs);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight })
    .add(await priorityFee(APP_URL), ...all);
  tx.sign(...signers);
  const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 3 });
  const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (!res.value.err) throw new Error(`EXPECTED FAILURE but succeeded: ${label} (${explorer(sig)})`);
  let details = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!details) {
    await new Promise((r) => setTimeout(r, 1500));
    details = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  }
  const errLine = (details?.meta?.logMessages ?? []).find((l) => /AnchorError|Error Code:|custom program error/i.test(l)) ?? JSON.stringify(res.value.err);
  console.log(`✓ [REJECTED on-chain] ${label}\n  ${explorer(sig)}\n  log: ${errLine}`);
  return { sig, errLine };
}

async function main() {
  const owner = loadKey(process.env.OWNER_KEYPAIR || "../solperp-notes/secrets/ui-burner.json");
  const delegate = Keypair.generate();
  const dummyRecipient = Keypair.generate().publicKey;
  const btc = market("BTC");

  console.log(`Owner:    ${owner.publicKey.toBase58()}`);
  console.log(`Delegate: ${delegate.publicKey.toBase58()} (ephemeral, never saved)`);
  console.log(`Oracle:   ${APP_URL}/api/oracle/price`);

  // Ensure owner has gas + trader + collateral, and fund ephemeral delegate with 0.01 SOL for gas/rent
  const ownerSol = (await connection.getBalance(owner.publicKey)) / LAMPORTS_PER_SOL;
  if (ownerSol < 0.005) await send("top up owner gas", [fund(owner.publicKey, 0.01)], deployer);
  await send("fund ephemeral delegate gas (0.01 SOL)", [fund(delegate.publicKey, 0.01)], deployer);

  const trader = await fetchTrader(program, owner.publicKey);
  if (!trader) {
    await send("init owner trader + faucet + deposit", [
      ix.initTrader(owner.publicKey, owner.publicKey),
      ix.createTokenAccount(owner.publicKey),
      ix.faucet(owner.publicKey),
      ix.deposit(owner.publicKey, usd(1000)),
    ], owner);
  } else if (trader.collateral < 100) {
    await send("owner faucet + deposit", [
      ix.createTokenAccount(owner.publicKey),
      ix.faucet(owner.publicKey),
      ix.deposit(owner.publicKey, usd(1000)),
    ], owner);
  }

  // 1. Owner approves session key ONCE (expiry 10 min, max margin $500)
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  await send("1. owner approve_agent (single owner signature)", [
    ix.approveAgent(owner.publicKey, delegate.publicKey, expiresAt, usd(500)),
  ], owner);

  const session = await fetchAgentSession(program, owner.publicKey);
  if (!session || session.delegate !== delegate.publicKey.toBase58()) {
    throw new Error("AgentSession PDA mismatch after approve_agent");
  }
  console.log(`  verified AgentSession PDA: delegate=${session.delegate}, expiresAt=${session.expiresAt}, maxMargin=$${session.maxMargin}`);

  // 2. Delegate trades with ZERO owner signatures
  const posId = new BN(Date.now());
  const posAddr = positionPda(owner.publicKey, posId).toBase58();
  const posRef = { address: posAddr, market: btc.address };

  await send("2a. delegate agent_open_position (BTC long, $50 margin, NO owner sig)", [
    await price(btc),
    ix.agentOpen(delegate.publicKey, owner.publicKey, btc, { id: posId, long: true, size: qty(0.001), margin: usd(50) }),
  ], delegate);

  await send("2b. delegate agent_add_margin (+$10, NO owner sig)", [
    ix.agentAddMargin(delegate.publicKey, owner.publicKey, posRef, usd(10)),
  ], delegate);

  await send("2c. delegate agent_remove_margin (-$5, NO owner sig)", [
    await price(btc),
    ix.agentRemoveMargin(delegate.publicKey, owner.publicKey, posRef, usd(5)),
  ], delegate);

  // 3. Delegate attempts ALL forbidden instructions — each MUST fail on-chain
  await sendExpectFail("3a. delegate attempts withdraw", [
    program.methods.withdraw(usd(10)).accountsPartial({
      owner: delegate.publicKey, protocol: PROTOCOL, authority: AUTHORITY,
      trader: traderPda(owner.publicKey), vault: VAULT, userToken: tokenAccount(owner.publicKey),
    }).instruction(),
  ], delegate);

  await sendExpectFail("3b. delegate attempts propose_transfer", [
    await price(btc),
    program.methods.proposeTransfer(dummyRecipient).accountsPartial({
      owner: delegate.publicKey, protocol: PROTOCOL, market: new PublicKey(btc.address),
      trader: traderPda(owner.publicKey), position: new PublicKey(posAddr),
      oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
    }).instruction(),
  ], delegate);

  await sendExpectFail("3c. delegate attempts accept_transfer", [
    await price(btc),
    program.methods.acceptTransfer().accountsPartial({
      receiver: delegate.publicKey, market: new PublicKey(btc.address),
      trader: traderPda(owner.publicKey), position: new PublicKey(posAddr),
      oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
    }).instruction(),
  ], delegate);

  await sendExpectFail("3d. delegate attempts set_backup", [
    program.methods.setBackup(dummyRecipient).accountsPartial({
      owner: delegate.publicKey, protocol: PROTOCOL, trader: traderPda(owner.publicKey),
    }).instruction(),
  ], delegate);

  // 2d. Delegate closes position with NO owner signature
  await send("2d. delegate agent_close_position (NO owner sig)", [
    await price(btc),
    ix.agentClose(delegate.publicKey, owner.publicKey, posRef),
  ], delegate);

  // 4. Owner revokes session key, then further delegate open MUST fail on-chain
  await send("4a. owner revoke_agent", [ix.revokeAgent(owner.publicKey)], owner);

  const postRevokeId = new BN(Date.now() + 1);
  await sendExpectFail("4b. delegate attempts agent_open_position AFTER revoke", [
    await price(btc),
    ix.agentOpen(delegate.publicKey, owner.publicKey, btc, { id: postRevokeId, long: true, size: qty(0.001), margin: usd(50) }),
  ], delegate);

  // Sweep remaining SOL from ephemeral delegate back to deployer (exact 5000 lamport base fee -> 0 balance)
  const left = await connection.getBalance(delegate.publicKey);
  if (left > 5_000) {
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: delegate.publicKey, blockhash, lastValidBlockHeight })
      .add(SystemProgram.transfer({ fromPubkey: delegate.publicKey, toPubkey: deployer.publicKey, lamports: left - 5_000 }));
    tx.sign(delegate);
    const sig = await connection.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
    await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    console.log(`✓ cleanup: sweep ephemeral delegate SOL back to deployer\n  ${explorer(sig)}`);
  }

  const depBal = (await connection.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL;
  console.log(`\nALL AGENT WALLET DEVNET CHECKS PASSED. Deployer remaining: ${depBal.toFixed(6)} SOL`);
}

main().catch((e) => {
  console.error("E2E ERROR:", e instanceof Error ? e.stack : JSON.stringify(e));
  process.exit(1);
});
