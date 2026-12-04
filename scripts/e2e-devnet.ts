/** Full rescue story with three fresh wallets: the owner, the thief (who holds the owner's key), the backup. */
import { BN } from "@coral-xyz/anchor";
import { Keypair } from "@solana/web3.js";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchPositions, fetchPrice, fetchTrader, positionPda, sol, usd } from "../lib/perp";
import { connection, deployer, fund, ix, program, RPC, send } from "./lib";

const [owner, thief, backup] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
const secretsDir = "/workspace/solperp-notes/secrets";
for (const [name, key] of [["e2e-owner.json", owner], ["e2e-thief.json", thief], ["e2e-backup.json", backup]] as const) {
  const path = join(secretsDir, name);
  writeFileSync(path, JSON.stringify(Array.from(key.secretKey)), { mode: 0o600 });
  chmodSync(path, 0o600);
}
const id = new BN(Date.now()), position = positionPda(owner.publicKey, id);
const O = owner.publicKey, T = thief.publicKey, B = backup.publicKey;
const price = await fetchPrice(connection);
console.log(`RPC ${RPC}\nPyth SOL/USD $${price.price.toFixed(2)} (±${price.conf.toFixed(3)})\nowner ${O}\nthief ${T}\nbackup ${B}\n`);

await send("fund test wallets with SOL for fees", [fund(O, 0.02), fund(T, 0.01), fund(B, 0.02)], deployer);
await send("faucet 1,000 mUSDC and deposit it", [ix.initTrader(O, O), ix.createTokenAccount(O), ix.faucet(O), ix.deposit(O, usd(1000))], owner);
await send("open long 2 SOL with 50 mUSDC margin, priced by Pyth", [ix.open(O, { id, long: true, size: sol(2), margin: usd(50) })], owner);
await send("register the backup wallet", [ix.setBackup(O, B)], owner);

await send("ATTACK: thief uses the stolen owner key to send the position to itself", [ix.proposeTransfer(O, position, T)], owner);
await send("ATTACK: thief requests a withdrawal of the free collateral", [ix.requestWithdraw(O, usd(900))], owner);
await send("thief creates a trader account", [ix.initTrader(T, T)], thief);
await assert.rejects(send("thief accepts early", [ix.acceptTransfer(T, position)], thief), /Timelocked/);
console.log("✓ thief tried to accept immediately: rejected by the timelock");

await send("DEFENCE: backup cancels the transfer", [ix.cancelTransfer(B, position, O)], backup);
await send("DEFENCE: backup rescues every position and all free collateral", [ix.initTrader(B, B), ix.rescue(B, O, B, [position], true)], backup);
assert.equal((await fetchPositions(program, { owner: B })).length, 1);
assert.equal((await fetchTrader(program, O))!.collateral, 0);

await send("backup closes the rescued position", [ix.close(B, position)], backup);
console.log(`\nbackup wallet now holds ${(await fetchTrader(program, B))!.collateral.toFixed(2)} mUSDC. The thief got nothing.`);
