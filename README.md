# Stalkit

[![Tests](https://github.com/gsas-bit23/stalkit/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/gsas-bit23/stalkit/actions/workflows/tests.yml)

[![Stalkit home page in light and dark mode](docs/home-light-dark.png)](https://stalkit.vercel.app)

**Watch the 48-second film:** https://youtu.be/n5A3otqwJ2I

Crypto perpetuals on Solana **devnet** (13 markets: SOL, BTC, ETH, JUP, JTO, PYTH and more), with three things other perp exchanges don't have:

1. **You choose who sees your positions.** In Private mode they run inside MagicBlock's private rollup (Intel TDX), hidden from everyone except you and the wallets you pick.
2. **You can send an open position to another wallet** without closing it.
3. **A backup wallet can rescue your account** if your key is stolen.

Around that sits a small professional network: you choose who can see your profile, and you are told who looked.

Devnet test money only. Built for the Solana Foundation "Perps and Prediction Markets" hackathon by Mateen Abbas.

## What is and is not private

**Standard and Fast positions are public.** Solana accounts and MagicBlock's public rollup can be read by anyone, so every position, balance and backup wallet there is visible straight from the network. The profile privacy settings are enforced by this app and its API: they decide what *this site* shows to whom. Chat messages are stored in the app's database and are not end-to-end encrypted.

### Private mode (MagicBlock · Private)

Private mode moves your trading account and position slots into MagicBlock's private ephemeral rollup, which runs in a TEE (Intel TDX). While the session runs, size, side, entry, margin, liquidation price and profit are hidden from everyone except the members of the slot's permission list: you, your backup wallet, the liquidation keeper, your session key and up to 8 viewers you choose (`er_set_privacy`).

| | Visible |
|---|---|
| Open positions, while the session runs | Hidden (members only) |
| Your wallet address, deposits and withdrawals | **Public** |
| That you use Stalkit, and each market's net result when you leave | **Public** |

- **You must close every position before leaving** (`commit_er` refuses otherwise), and slots forget their owner before they return to Solana, so no size, side or entry ever reaches the base layer.
- **Liquidation still works:** the keeper is on every list, and any wallet in the same rollup may try a blind `er_liquidate`. Every miss fails with the same error, so a guess reveals only "not liquidatable".
- **The backup wallet can rescue** a private session (`rescue_in_er`); rescued positions return to Solana in plain view.
- **Trust:** you trust MagicBlock's TEE and operator, and MagicBlock's price pusher (as in Fast mode).

### Private balance (beta)

The Private page uses [Helius Privacy Rings](https://www.helius.dev/docs/privacy) on devnet. You can add mUSDC to a private balance, send it to another trader, and move it into a trading account.

| | On-chain |
|---|---|
| Amount of a private send | Hidden |
| Private balance, after you have sent or received privately | Hidden |
| Which wallets are involved, at every step | **Public** |
| Amounts added and withdrawn | **Public** |
| Positions, trading accounts, backup wallets | **Public** (use Private mode to hide positions) |

So it hides *how much* one trader sends another. It does **not** unlink a trading wallet from a main wallet. Helius' open ring keeps sender and recipient public; only its custom rings hide them.

The private key is made from a wallet signature and stays in the browser. Balances are decrypted there. A backup wallet cannot rescue a private balance. The SDK is an alpha release.

## Stolen-key rescue

You register a backup wallet, ideally one kept on separate hardware. From then on:

| Someone with your key tries to… | What happens |
|---|---|
| Send a position to another wallet | Waits out a timelock, then the receiver must accept. You or the backup can cancel. |
| Close positions and withdraw the cash | Withdrawals wait out the same timelock. You or the backup can cancel. |
| Replace or remove the backup wallet | Waits out a timelock. The **current** backup stays in charge and can cancel. |
| Send things to the backup wallet | Instant. That only helps you. |

At any moment the backup wallet (or you) can call `rescue_to_backup`, which moves positions from every market and all free collateral to the backup in one transaction. It needs no price and no health check, so a stale oracle cannot block it.

Design choices worth knowing:

- **Withdrawals are timelocked only when a backup is set.** Otherwise a thief would skip the transfer timelock by closing and withdrawing. Accounts without a backup withdraw instantly and have no protection.
- **The first backup is set instantly.** There is nothing to protect yet. Only later changes wait.
- **The backup wallet is fully trusted.** It can take everything, instantly. If *that* key is stolen, nothing here helps.
- **A thief can still trade badly** with your account until you rescue it. They cannot profit from it by trading against you, because the counterparty is a pool priced by Pyth, not an order book or a curve that trades can push around.

## Agent wallet / session key (1-click trading)

You can approve a browser-local delegate keypair once (one main-wallet signature) with an expiry and optional per-trade margin cap. After approval, trading does not ask your main wallet for popups.

| Action | Allowed with session key? | Enforced where? |
|---|---|---|
| Open position (`agent_open_position`) | **Yes** (within expiry & optional `max_margin`) | On-chain (`AgentSession` PDA) |
| Close position (`agent_close_position`) | **Yes** (within expiry) | On-chain (`AgentSession` PDA) |
| Close part of a position (`agent_reduce_position`) | **Yes** (within expiry) | On-chain (`AgentSession` PDA) |
| Add / remove margin (`agent_add_margin`, `agent_remove_margin`) | **Yes** (within expiry & optional `max_margin` on add) | On-chain (`AgentSession` PDA) |
| Withdraw or request withdrawal | **Never** | On-chain (requires main wallet `owner` signer) |
| Transfer a position (`propose_transfer`) | **Never** | On-chain (requires main wallet `owner` signer) |
| Accept a transferred position (`accept_transfer`) | **Never** | On-chain (requires `receiver` signer) |
| Change / finalize backup wallet or rescue | **Never** | On-chain (requires `owner` or `backup` signer) |
| Approve or revoke another session key | **Never** | On-chain (requires `owner` signer) |

Honest security boundaries:
- **Where the key lives:** the delegate keypair is generated in your browser and stored in `localStorage` (`stalkit:agent:<wallet>`). It is never sent to the server, logged, or committed.
- **Expiry & revoke:** expiry is checked on-chain against Solana's clock (`now < expires_at`, max 7 days). Clicking **Revoke** closes the `AgentSession` PDA immediately on-chain (returning its rent to you) and sweeps leftover delegate gas back to your main wallet.
- **What a compromised browser can still do until expiry/revoke:** trade badly (open/close/adjust margin within the cap) and spend the tiny SOL gas balance (~0.02 SOL) loaded on the session key. It cannot withdraw your mUSDC, transfer your positions, or weaken your backup wallet, and your backup wallet can still rescue positions opened by the session key at any time.

## Trading

- Isolated margin, up to 10x on SOL, BTC and ETH and 3x to 5x elsewhere, 5% maintenance margin, 0.1% fee on open and close.
- **Markets (13):** SOL, BTC, ETH, HYPE, JITOSOL, JUP, PYTH, RAY, JTO, MSOL, INF, JLP, ORE. HYPE and RAY trade in Fast and Private only (MagicBlock's Lazer feed). Each has its own Pyth feed, leverage limit, open interest cap and pool, so a loss in one cannot drain another. The list is [`lib/markets.json`](lib/markets.json).
- **Counterparty:** each market has its own mock USDC pool. Open interest per side is capped by that pool and by the market's limit.
- **Partial close** (`reduce_position`, `agent_reduce_position`, `er_reduce_position`): closes part of a position at the current price, exactly like a full close of that part with the same share of margin and borrow fee; the rest keeps its entry. At least 1 mUSDC of margin must stay, and a position waiting to be sent cannot shrink.
- **Sending a position** moves its margin, entry price and profit with it. It must be healthy when sent and when accepted.
- **Liquidation** is permissionless and pays the liquidator 0.5% of notional from the margin.
- **Borrow fee:** every open position pays its market's pool 0.001% of its entry notional per hour (about 8.8% a year), in every mode. It is worked out from the position's open time (`BORROW_PER_HOUR` in `lib.rs`), so no account stores it. It counts in every health check (liquidation, removing margin, sending) and is taken from the margin on close and liquidation. Positions opened before the fee started (`BORROW_START`, Dec 8 2026) pay only from then.

Known limits: no funding between longs and shorts (the borrow fee does not depend on which side is larger; skew-based funding is planned for the mainnet program). The admin can lengthen timelocks (30 seconds to 7 days) at once; shortening them waits 24 hours in a public proposal (see Admin changes). Transfers already in progress keep their deadline.

### Prices

Every real market reads Pyth directly on chain. No Stalkit server can set or change a price. `programs/solperp/src/oracle.rs` holds every check, and `lib/price-feeds.ts` runs the same checks in the app before you sign.

| Where the trade runs | Price source | Accepted when |
|---|---|---|
| **Standard** (Solana) | The market's Pyth receiver `PriceUpdateV2` account: Pyth's account for the feed, or a newer update anyone posts | Fully Wormhole-verified, the market's feed id, no older than the market's age limit (devnet: **35 seconds** for BTC and ETH, **60** for the rest), not older than the last price this market used, confidence at most 1% |
| **Fast / Private** (MagicBlock ER) | MagicBlock's real-time oracle (Pyth Lazer) for markets with a Lazer feed (SOL, BTC, ETH, HYPE, JUP, PYTH, RAY, JTO). The other five (JITOSOL, MSOL, INF, JLP, ORE) would read the ER's copy of the Solana account, which devnet does not keep fresh, so the app offers them in Standard only | Lazer: at most 10 seconds old, confidence at most 1% |

Entry and exit prices include the confidence interval, against the trader. A price may be up to 10 seconds ahead of the validator's clock, because ER and Solana clocks differ slightly.

When the Pyth account is too old for a Standard trade, the app fetches a newer Wormhole-signed update from `/api/oracle/update` and posts it in the same flow (`lib/pyth-post.ts`). That relay is not trusted: Pyth's receiver checks the guardian signatures on chain before the program sees the price.

What to know:

- **Devnet age limits are long because free Pyth updates are slow.** Hermes (Pyth's update service) needs an API key since August 2026. With `PYTH_HERMES_API_KEY` set, the relay serves updates a few seconds old. Without it, the relay rebuilds updates from Pyth's mainnet transactions. In a 3-minute sample (December 2026) those arrived about every 54 seconds for most markets and every 21 seconds for BTC and ETH. So each market's limit (`maxPriceAge` in `lib/markets.json`, set on chain by `configure-oracles.ts`) is 60 seconds, or 35 for BTC and ETH. A Standard trade can still fail with "No fresh Pyth price" for a few seconds just before the next update arrives. Fast trades are not affected.
- **A long window lets a trader pick among recent prices.** Any verified update for the feed is valid, so within the window a trader can choose a price up to a minute old, though a market's price never moves back in time. That is acceptable on devnet only. **Mainnet will use Pyth Pro (Lazer)**, whose signed prices are milliseconds old, with a window of a few seconds. The admin can shorten a market's limit (5 to 60 seconds) with `set_max_price_age` at once; a longer limit waits 24 hours in a public proposal.
- **Fast mode trusts MagicBlock's pusher.** MagicBlock's oracle does not check Pyth Lazer's signatures on chain; the program checks the account's address, owner and age.
- **BTC and ETH use community-maintained Pyth price accounts** (push oracle shard 7), because Pyth [stopped updating its own](https://dev-forum.pyth.network/t/deprecation-notice-push-feeds-solana-november-15th-2026/863) in November 2026. They hold genuine Pyth prices and pass the same checks as the others. If whoever updates them stops, Standard positions on those markets cannot be closed until it resumes or someone posts an update.
- **HYPE and RAY trade in Fast and Private only** (`rollupOnly` in `lib/markets.json`). Nobody keeps their Solana Pyth account fresh (`scripts/scan-feeds.ts` checks), but MagicBlock's Lazer feed inside the rollups is live. The server does not sign them, the app shows the rollup price, and Standard trades are not offered. A Fast session cannot **Exit & settle** while a HYPE or RAY position is open, because on Solana it could be neither closed nor liquidated. The app enforces this; the program does not, so a client that undelegates such a position leaves it on Solana with no fresh price to close it at.
- **Liquidators** pass the market's Pyth account (posting a newer update first if needed) with `liquidate`. Use one market per transaction, because feeds refresh at different moments.
- **One exception: the PRIVTEST demo market** (devnet liquidation demo only) uses prices signed by this app's server (`/api/oracle/price`), carried as an Ed25519 instruction. There you trust the signer. No real market reads them.

### Add a market

One command lists a Pyth feed. It takes the id from Pyth's own catalogue, and refuses feeds that are not being updated on mainnet.

```bash
pnpm tsx scripts/add-market.ts --symbol JTO --leverage 5 --oi-cap 250_000
```

## Mainnet data, devnet trading

**Transactions only ever go to devnet. Everything that is only read comes from mainnet.** The site marks which is which. The exceptions are this app's own state (positions, balances, trades), which lives in the devnet program, and prices, which the program reads from devnet's Pyth accounts.

| | Network | Source | Cached |
|---|---|---|---|
| Prices | Devnet | Pyth accounts on Solana, MagicBlock's Lazer feed in ERs; newer Pyth updates rebuilt from mainnet when needed | 2 s (relay) |
| Token names and logos | Mainnet | Helius DAS | 1 day |
| Priority fee hint | Mainnet | Helius `getPriorityFeeEstimate` | 20 s |
| Profile: portfolio and USD value | Mainnet | Helius Wallet API `balances` | 5 min |
| Profile: NFTs | Mainnet | Helius DAS `searchAssets` | 10 min |
| Profile: wallet history | Mainnet | Helius Parsed Events | 2 min |
| Profile: known name, wallet age | Mainnet | Wallet API `identity`, `getTransactionsForAddress` | 1 day |
| Profile: positions and Stalkit trades | **Devnet** | The program, `getTransactionsForAddress` | no |
| Trades, transfers, rescue, private balance | **Devnet** | | no |

- **Privacy.** The portfolio and history follow the profile's visibility setting, like the rest of the profile. The server does not even fetch them for a viewer who is not allowed. The same data is public on the chain.
- **Fees.** This app's accounts do not exist on mainnet, so the hint is Jupiter Perpetuals' medium fee. `lib/fees.ts` keeps it between 1,000 and 50,000 microlamports per compute unit: never the lowest tier, and at most 0.00007 SOL for the largest possible transaction.
- **Spam.** Tokens without a known price, dust, compressed NFTs and NFTs with a call to action for a name are hidden. The filter is simple and will miss some.
- **USD values** are Helius estimates, updated hourly.
- **Pictures** go through `/api/image`, so whoever made an NFT cannot see who is looking at it.

### Helius

All calls are made by the server, on the developer plan. The browser never contacts Helius. Devnet RPC goes through `/api/rpc`, a small proxy that allows the methods the app needs, limits requests per visitor and adds the API key. The mainnet client in `lib/server/rpc.ts` has no way to send a transaction.

**Webhook:** Helius calls `/api/helius-webhook` for every transaction of the devnet program. The route checks a shared secret and adds notifications when a position is opened, sent, offered to you, rescued or liquidated. `scripts/helius-webhook.ts` creates it.

Not used: Sender (it would send mainnet transactions) and Parsed Streams (needs an always-open connection, which this serverless app does not have).

## Signatures

Viewing a profile, following, messaging and editing your profile each need a free wallet signature, never a transaction. The server checks the signature, site, age (5 minutes) and a one-time nonce. Signing in gives a 12-hour token that can only read your own notifications and messages, and mark notifications as read.

## Run it

```bash
pnpm install
cp .env.example .env.local      # fill in the database values
pnpm dev

anchor build                    # needed once before the program tests
pnpm test                       # program (LiteSVM), audit regression and API tests
scripts/deploy-devnet.sh        # deploy, list the markets, run the rescue story on devnet
pnpm tsx scripts/e2e-agent-wallet.ts  # live devnet verification for agent wallet / session key
```

Program tests run the compiled program in LiteSVM with Pyth receiver, MagicBlock Lazer and signed demo price accounts, so they use the same oracle code as devnet.

**Database.** The server never sends SQL text. It calls one named function per operation (`srv_inbox`, `srv_follow`, …), each gated by `SOLPERP_SUPABASE_SERVER_SECRET`, and every table has row level security with no policies, so the publishable key reaches nothing else. To set up or upgrade a Supabase project, run `supabase/migrations/20261207000000_named_server_functions.sql` in its SQL editor and store the secret's hash once, as that file's header shows. Then deploy the app, then run `20261207000100_drop_srv_exec.sql` to remove the old run-any-SQL function, and `20261207000200_spam_limits_and_nonce_pruning.sql` (per-wallet message limit, no repeated view or follow notifications, old nonces deleted), and `20261208000000_drop_plaintext_server_secret.sql` (removes the old `app_private` copy of the secret, if a project still has one). The API tests run the same migrations in an in-process Postgres.

`SESSION_SECRET` (32+ random bytes, its own value) signs sign-in tokens and image links. The server refuses to issue or accept tokens without it. Rate limits key on Vercel's `x-real-ip`; they are per server instance, so they slow one visitor down rather than enforce an exact global cap.

**Admin changes.** The admin key lists markets and tunes settings. A change that can only make users safer applies at once: a shorter price age limit, longer timelocks, fewer ER validators, and the first validator list and keeper. Anything that could weaken a protection goes through `propose_change`: a longer price age limit, shorter timelocks, an added validator, a new keeper, or a new admin. The proposal sits on chain for `ADMIN_DELAY` (24 hours), and the app lists it on the Security page. After that, anyone can `apply_change`, and the admin can `cancel_change` before then. Handing over the admin role must be signed by the new admin, so it can move to a key or a Squads multisig vault that can sign. `scripts/admin-changes.ts` lists, applies and cancels proposals. The PRIVTEST demo-price signer (`set_oracle`) can still be replaced at once, so a leaked key can be swapped out quickly. The admin is still a single deployer key on devnet, and so is the upgrade authority; moving both to a multisig is a mainnet step.

**Content Security Policy.** `proxy.ts` sends a policy with a fresh nonce on every page: only the app's own nonced scripts run (`'strict-dynamic'`), and the browser may only connect to this app, Coinbase (charts), Pyth and the MagicBlock hosts (`lib/csp.ts`). Pages therefore render per request. It is enforced. Violations are logged by `/api/csp-report` as `csp violation: …` lines, and `scripts/ui-regression.ts` fails on any it sees (a report-only run caught the Private attestation check calling `pccs.phala.network`, now allowed). `CSP_REPORT_ONLY=1` switches back to `Content-Security-Policy-Report-Only` without a code change. `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` and `Permissions-Policy` are always on (`next.config.ts`).

### Devnet deployment and audit fixes

The program was redeployed under a new id for the December 2026 audit fixes. The old deployment (`76Kd2d…jofKd`) keeps its accounts but the app no longer points at it. After a fresh deploy, run in order: `init-protocol.ts`, `configure-oracles.ts` (Lazer feeds, price ages, ER validator allowlist, PRIVTEST), `set-keeper.ts`.

- **Pyth receiver prices** are accepted for 15 seconds by default, and on devnet for 35 (BTC, ETH) or 60 seconds (`set_max_price_age`, 5 to 60 per market), and a market never accepts a Pyth price older than the last one it used. Lazer prices in ERs: 10 seconds.
- **Ephemeral rollups:** accounts can only be delegated to validators on the admin's allowlist. Before delegating, a session reserves part of each market's open interest cap and pool on Solana (`reserve_er_capacity`, limited by collateral x max leverage). ER trades are bounded by that reservation and paid only from it; `settle_er_market` returns the rest. So concurrent sessions can never exceed a market's cap or pay out more than its pool.
- **`remove_margin`** reads the market's own price source.
- `tests/audit.test.ts` checks after every step that the vault equals collateral + margins + pools + ER session pools + rescue escrow.

`e2e-er.ts`, `e2e-rescue-er.ts`, `e2e-private.ts` and `e2e-trustless.ts` passed against the new deployment on 2026-12-07. Afterwards the vault matched every account to the unit, counting one keeper Trader that was still delegated to the TEE.

For demos, open the site with `?burner=alice` to get a throwaway wallet stored in the browser. Different names give different wallets. `?burner=off` turns it off. Devnet only.

| Path | What |
|---|---|
| `programs/solperp` | The Anchor program (on-chain name is still `solperp`), on devnet at `6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb` |
| `lib/perp.ts` | Typed client, shared by app, API, tests and scripts |
| `lib/price-feeds.ts`, `lib/pyth-post.ts`, `lib/server/pyth-relay.ts` | The program's price checks mirrored in the app, posting a newer Pyth update, and the update relay |
| `lib/oracle.ts`, `lib/server/oracle.ts` | Server-signed prices (PRIVTEST demo market only) |
| `lib/server/mainnet.ts` | Everything read from mainnet except prices |
| `lib/shielded.ts`, `app/private` | Private balance |
| `lib/server`, `app/api` | Signature checks, visibility rules, social data |
| `lib/config.ts` | `APP_NAME`, the only place the display name is set |
