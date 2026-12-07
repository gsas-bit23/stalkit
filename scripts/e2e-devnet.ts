/** Full rescue story with three fresh wallets: the owner, the thief (who holds the owner's key), the backup.
 *  The owner has positions on two markets (default SOL and JUP; pass two other symbols to change them). */
import { BN } from "@coral-xyz/anchor";
import { Keypair } from "@solana/web3.js";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchPositions, fetchPrices, fetchTrader, positionPda, qty, usd, type Market } from "../lib/perp";
import { APP_URL, deployer, fund, ix, market, price, program, RPC_NAME, send } from "./lib";

const [owner, thief, backup] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
const secretsDir = `${process.env.NOTES || "../solperp-notes"}/secrets`;
for (const [name, key] of [["e2e-owner.json", owner], ["e2e-thief.json", thief], ["e2e-backup.json", backup]] as const) {
  const path = join(secretsDir, name);
  writeFileSync(path, JSON.stringify(Array.from(key.secretKey)), { mode: 0o600 });
  chmodSync(path, 0o600);
}
const O = owner.publicKey, T = thief.publicKey, B = backup.publicKey;
const [first, second] = (process.argv.length > 3 ? process.argv.slice(2) : ["SOL", "JUP"]).map(market);
const prices = await fetchPrices(APP_URL);
console.log(`${new Date().toISOString()}  RPC ${RPC_NAME}`);
for (const m of [first, second]) {
  const p = prices[m.address]!;
  console.log(`Mainnet Pyth ${m.symbol}/USD $${p.price.toPrecision(5)} (±${p.conf.toPrecision(2)}), ${Math.round(Date.now() / 1000 - p.publishedAt)}s old`);
}
console.log(`owner ${O}\nthief ${T}\nbackup ${B}\n`);

const order = (m: Market, long: boolean, id: BN) => ({
  ref: { address: positionPda(O, id).toBase58(), market: m.address },
  open: () => ix.open(O, m, { id, long, size: qty(100 / prices[m.address]!.price), margin: usd(50) }),
});
const a = order(first, true, new BN(Date.now())), b = order(second, false, new BN(Date.now() + 1));

await send("fund test wallets with SOL for fees", [fund(O, 0.02), fund(T, 0.01), fund(B, 0.02)], deployer);
await send("faucet 1,000 mUSDC and deposit it", [ix.initTrader(O, O), ix.createTokenAccount(O), ix.faucet(O), ix.deposit(O, usd(1000))], owner);
await send(`open $100 ${first.symbol} long with 50 mUSDC margin, priced by signed mainnet Pyth`, [price(first), a.open()], owner);
await send(`open $100 ${second.symbol} short with 50 mUSDC margin, priced by signed mainnet Pyth`, [price(second), b.open()], owner);
await send("register the backup wallet", [ix.setBackup(O, B)], owner);

// One priced market per transaction: Pyth refreshes each feed at its own moment, so two are rarely fresh together.
for (const [m, p] of [[first, a], [second, b]] as const)
  await send(`ATTACK: thief uses the stolen owner key to send the ${m.symbol} position to itself`, [price(m), ix.proposeTransfer(O, p.ref, T)], owner);
await send("ATTACK: thief requests a withdrawal of the free collateral", [ix.requestWithdraw(O, usd(800))], owner);
await send("thief creates a trader account", [ix.initTrader(T, T)], thief);
for (const p of [a, b]) await assert.rejects(send("thief accepts early", [price(p === a ? first : second), ix.acceptTransfer(T, p.ref)], thief), /Timelocked/);
console.log("✓ thief tried to accept both immediately: rejected by the timelock");

await send(`DEFENCE: backup cancels the ${second.symbol} transfer`, [ix.cancelTransfer(B, b.ref, O)], backup);
await send("DEFENCE: backup rescues the positions on both markets and all free collateral in one transaction", [ix.initTrader(B, B), ix.rescue(B, O, B, [a.ref, b.ref], true)], backup);
const rescued = await fetchPositions(program, { owner: B });
assert.deepEqual(rescued.map((p) => p.market).sort(), [first.address, second.address].sort());
assert.equal((await fetchTrader(program, O))!.collateral, 0);

for (const [m, p] of [[first, a], [second, b]] as const) await send(`backup closes the rescued ${m.symbol} position`, [price(m), ix.close(B, p.ref)], backup);
console.log(`\nbackup wallet now holds ${(await fetchTrader(program, B))!.collateral.toFixed(2)} mUSDC. The thief got nothing.`);
