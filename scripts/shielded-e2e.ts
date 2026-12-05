/** Privacy Rings on devnet, end to end: deposit, private transfer to a second person, withdraw into their trading account.
 *  Uses the Helius endpoints directly, or the app's proxy when APP_URL is set. */
import { Keypair } from "@solana/web3.js";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import nacl from "tweetnacl";
import { fetchTrader, usd } from "../lib/perp";
import { openShielded, UNLOCK_MESSAGE } from "../lib/shielded";
import { connection, deployer, fund, ix, loadKey, program, send } from "./lib";

const wallet = (name: string) => {
  const file = `../solperp-notes/secrets/ring-${name}.json`;
  if (!existsSync(file)) writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return loadKey(file);
};
const key = process.env.HELIUS_API_KEY, app = process.env.APP_URL;
const urls = app ? { solanaRpcUrl: `${app}/api/rpc`, indexerUrl: `${app}/api/spr`, proverUrl: `${app}/api/spr` } : { solanaRpcUrl: `https://devnet.helius-rpc.com/?api-key=${key}` };
const calls = new Set<string>(), plain = globalThis.fetch;
globalThis.fetch = (u, init) => { const x = new URL(u instanceof Request ? u.url : String(u)); calls.add(`${init?.method ?? "GET"} ${x.host}${x.pathname}`); return plain(u, init); };

const main = wallet("main"), friend = wallet("friend"), M = main.publicKey, F = friend.publicKey;
const open = (w: Keypair) => openShielded(nacl.sign.detached(new TextEncoder().encode(UNLOCK_MESSAGE), w.secretKey), urls);
const tx = (label: string, sig: string) => console.log(`✓ ${label}\n  https://explorer.solana.com/tx/${sig}?cluster=devnet`);
const a = await open(main), b = await open(friend);
console.log(`via ${app ?? "Helius directly"}\nmain wallet ${M}, its private wallet ${a.owner}\nfriend wallet ${F}, its private wallet ${b.owner}\n`);

if (!(await program.account.trader.fetchNullable((await import("../lib/perp")).traderPda(M)))) {
  await send("fund two test wallets", [fund(M, 0.03), fund(F, 0.03)], deployer);
  await send("main wallet gets 1,000 mUSDC", [ix.initTrader(M, M), ix.createTokenAccount(M), ix.faucet(M)], main);
}
const before = [await a.sync(), await b.sync()];
console.log("private balances before:", before);
await send("main deposits 50 mUSDC into its private balance (amount public)", [...(await a.topUp(M)), await a.deposit(M, 50)], main);
for (let i = 0; i < 20 && (await a.sync()) !== before[0] + 50; i++) await new Promise((r) => setTimeout(r, 1000));
assert.equal(await a.sync(), before[0] + 50);
tx("main sends 30 privately to the friend (amount encrypted)", await a.send(b.privateAddress, 30));
assert.equal(await a.sync(), before[0] + 20);
assert.equal(await b.sync(), before[1] + 30);
const up = await b.topUp(F);
if (up.length) await send("friend adds fee money to their private key", up, friend);
tx("friend withdraws 25 to their wallet (amount public)", await b.withdraw(F, 25));
assert.equal(await b.sync(), before[1] + 5);
const had = (await fetchTrader(program, F))?.collateral ?? 0;
await send("friend moves it into their trading account", [...(had || (await fetchTrader(program, F)) ? [] : [ix.initTrader(F, F)]), ix.deposit(F, usd(25))], friend);
assert.equal((await fetchTrader(program, F))!.collateral, had + 25);
console.log(`\nprivate balances after: main ${await a.sync()}, friend ${await b.sync()}. Friend trading account: ${had + 25} mUSDC`);
console.log("endpoints called:\n ", [...calls].sort().join("\n  "));
void connection;
