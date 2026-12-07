/** One-time idempotent devnet setup: calls `set_lazer_feed` on every market in lib/markets.json that has a
 *  verified MagicBlock Lazer feed on devnet-as + devnet-tee, and ensures a SignedDemo PRIVTEST market exists. */
import * as perp from "../lib/perp";
import { deployer, ix, program, send } from "./lib";
import { TEST_FEED, testMarketInfo } from "./private-lib";

async function main() {
  // 1. Set MagicBlock Lazer feeds on real markets (once per market, immutable afterwards).
  const toSet = [];
  for (const m of perp.MARKETS) {
    if (!m.lazerId) continue;
    const acc = await program.account.market.fetch(perp.marketPda(m.index));
    const cfg = acc.oracleCfg;
    if (cfg.kind !== 0) {
      console.log(`skip ${m.symbol}: kind=${cfg.kind}`);
      continue;
    }
    if (cfg.lazerId === m.lazerId) {
      console.log(`ok   ${m.symbol} (index ${m.index}): lazerId=${cfg.lazerId} expo=${cfg.lazerExpo} bump=${cfg.lazerBump}`);
      continue;
    }
    if (cfg.lazerId !== 0) {
      throw new Error(`${m.symbol} already has different lazerId=${cfg.lazerId}`);
    }
    toSet.push(m);
  }
  if (toSet.length) {
    const ixs = toSet.map((m) => ix.setLazerFeed(deployer.publicKey, m));
    const sig = await send(`set_lazer_feed for ${toSet.map((m) => m.symbol).join(",")}`, ixs, deployer);
    console.log("set_lazer_feed tx:", sig);
  }

  // 1b. Per-market Pyth age limit from lib/markets.json `maxPriceAge` (0 on chain = program default).
  const ages = [];
  for (const m of perp.MARKETS) {
    const want = m.maxPriceAge ?? 0;
    const have = (await program.account.market.fetch(perp.marketPda(m.index))).oracleCfg.maxAge;
    if (want && want !== have) ages.push(ix.setMaxPriceAge(deployer.publicKey, m, want));
  }
  if (ages.length) console.log("set_max_price_age tx:", await send(`set_max_price_age x${ages.length}`, ages, deployer));

  // 2. Ensure a SignedDemo (kind=1) PRIVTEST market exists.
  //    (Pre-upgrade index 13 was created before oracle_cfg existed, so its kind is 0 and cannot use SignedDemo.)
  const { marketCount } = await program.account.protocol.fetch(perp.PROTOCOL);
  let demoIdx = -1;
  for (let i = perp.MARKETS.length; i < marketCount; i++) {
    const m = await program.account.market.fetchNullable(perp.marketPda(i));
    if (m && m.oracleCfg.kind === 1 && Buffer.from(m.params.feedId).toString("hex") === TEST_FEED) {
      demoIdx = i;
      break;
    }
  }
  if (demoIdx >= 0) {
    console.log(`ok   PRIVTEST SignedDemo at index ${demoIdx} (${perp.marketPda(demoIdx).toBase58()})`);
  } else {
    const info = testMarketInfo(marketCount);
    const sig = await send(`add_market PRIVTEST (SignedDemo, index ${info.index})`, [ix.addMarket(deployer.publicKey, info)], deployer);
    console.log(`created PRIVTEST SignedDemo at index ${info.index} (${perp.marketPda(info.index).toBase58()}) tx:`, sig);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
