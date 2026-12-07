/** Devnet proof: Standard (Solana L1) trading on markets whose sponsored Pyth push account is stale,
 *  by posting a fresh Wormhole-verified Hermes update in the same flow (lib/pyth-post.ts).
 *
 *  pnpm tsx scripts/e2e-hermes-standard.ts [SYMBOL ...]   (default ETH JUP)
 *  Log: /workspace/solperp-notes/v2/e2e-hermes-standard.txt */
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import BN from "bn.js";
import { Keypair, LAMPORTS_PER_SOL, type TransactionInstruction } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID } from "../lib/er";
import * as perp from "../lib/perp";
import { feedStatus } from "../lib/price-feeds";
import { buildPostedPriceTxs, consumerTxIndex, fetchPythUpdates } from "../lib/pyth-post";
import { connection, deployer, fund, ix, loadKey, program, send } from "./lib";
import { APP, logger } from "./private-lib";

const NOTES = process.env.NOTES || "../solperp-notes";
const log = logger(process.env.OUT || `${NOTES}/v2/e2e-hermes-standard.txt`);
const path = `${NOTES}/secrets/v2-hermes-trader.json`;
if (!existsSync(path)) { writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 }); chmodSync(path, 0o600); }
const trader = loadKey(path);
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;

async function sendPosted(label: string, m: perp.Market, ixs: TransactionInstruction[]) {
  const u = await fetchPythUpdates([m.feedId], { base: APP });
  const txs = await buildPostedPriceTxs({ connection, payer: trader.publicKey, feedIds: [m.feedId], updates: u.map((x) => x.update), ixs, microLamports: 5_000 });
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const sigs: string[] = [];
  for (const { tx, signers } of txs) {
    tx.message.recentBlockhash = blockhash;
    tx.sign([trader, ...signers]);
    if (tx.serialize().length > 1232) throw new Error("tx too large");
    const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 });
    const c = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (c.value.err) throw new Error(`${label}: ${sig} failed ${JSON.stringify(c.value.err)}`);
    sigs.push(sig);
  }
  const main = sigs[consumerTxIndex(txs, perp.PROGRAM_ID)];
  log(`✓ ${label} — ${txs.length} txs (post VAA/update → instruction → close), update publish ${u[0].publishTime} (${Math.floor(Date.now() / 1000) - u[0].publishTime}s old at send end), source ${u[0].source}${u[0].sourceTx ? ` mainnet tx ${u[0].sourceTx}` : ""}`);
  log(`  instruction tx: ${explorer(main)}`);
  for (const s of sigs) if (s !== main) log(`  helper tx: ${explorer(s)}`);
  return main;
}

async function main() {
  const symbols = process.argv.slice(2).length ? process.argv.slice(2) : ["ETH", "JUP"];
  log(`# Standard (L1) with posted Hermes updates — ${new Date().toISOString()}`);
  log(`program ${perp.PROGRAM_ID.toBase58()} | trader ${trader.publicKey.toBase58()}`);
  log("\n## Sponsored shard-0 push accounts on devnet (program needs age ≤ 60 s)");
  for (const m of perp.MARKETS) {
    const s = await feedStatus(connection, m, "l1");
    log(`${m.symbol.padEnd(8)} ${s.ok ? `fresh, age ${s.age}s` : s.reason}`);
  }
  if ((await connection.getBalance(trader.publicKey)) < 0.03 * LAMPORTS_PER_SOL) await send("fund v2 Hermes trader 0.05 SOL", [fund(trader.publicKey, 0.05)], deployer);
  if ((await connection.getAccountInfo(perp.traderPda(trader.publicKey)))?.owner.equals(DELEGATION_PROGRAM_ID)) throw new Error("trader delegated");
  const t = await perp.fetchTrader(program, trader.publicKey);
  const setup: (Promise<TransactionInstruction> | TransactionInstruction)[] = [];
  if (!t) setup.push(ix.initTrader(trader.publicKey, trader.publicKey));
  if (!t || t.collateral < 200) setup.push(ix.createTokenAccount(trader.publicKey), ix.faucet(trader.publicKey), ix.deposit(trader.publicKey, perp.usd(1000)));
  if (setup.length) await send("trader setup (init, faucet, deposit)", setup, trader);

  for (const sym of symbols) {
    const m = perp.MARKETS.find((x) => x.symbol === sym)!;
    log(`\n## ${sym}-PERP Standard open + close`);
    const price = (await fetchPythUpdates([m.feedId], { base: APP }))[0].price;
    const id = new BN(Date.now());
    const size = 20 / price;
    const ref = { address: perp.positionPda(trader.publicKey, id).toBase58(), market: m.address };
    await sendPosted(`L1 open ${sym} LONG ~$20 notional (freshly posted Pyth PriceUpdateV2)`, m, [
      await ix.open(trader.publicKey, m, { id, long: true, size: perp.qty(size), margin: perp.usd(10), limit: perp.px(price * 1.02) }),
    ]);
    const opened = await program.account.position.fetch(ref.address);
    await sendPosted(`L1 partial close ${sym}: half (reduce_position)`, m, [await ix.reduce(trader.publicKey, ref, opened.size.divn(2))]);
    const left = await program.account.position.fetch(ref.address);
    log(`  size ${opened.size.toString()} -> ${left.size.toString()}, margin ${opened.margin.toString()} -> ${left.margin.toString()}`);
    if (!left.size.eq(opened.size.sub(opened.size.divn(2)))) throw new Error("partial close left the wrong size");
    await sendPosted(`L1 close ${sym} (freshly posted Pyth PriceUpdateV2)`, m, [await ix.close(trader.publicKey, ref)]);
  }
  log(`\ntrader SOL left: ${(await connection.getBalance(trader.publicKey)) / LAMPORTS_PER_SOL}`);
}
main().then(() => process.exit(0));
