# Stalkit

Crypto perpetuals on Solana **devnet** (SOL, JUP, JTO, PYTH and more), with two things other perp exchanges don't have:

1. **You can send an open position to another wallet** without closing it.
2. **A backup wallet can rescue your account** if your key is stolen.

Around that sits a small professional network: you choose who can see your profile, and you are told who looked.

Devnet test money only. Built for the Solana Foundation "Perps and Prediction Markets" hackathon by Mateen Abbas.

## What is and is not private

**Positions are not private on-chain.** Solana accounts are public, so anyone can read every position, balance and backup wallet straight from the network. The privacy settings here are enforced by this app and its API: they decide what *this site* shows to whom. Chat messages are stored in the app's database and are not end-to-end encrypted.

### Private balance (beta)

The Private page uses [Helius Privacy Rings](https://www.helius.dev/docs/privacy) on devnet. You can add mUSDC to a private balance, send it to another trader, and move it into a trading account.

| | On-chain |
|---|---|
| Amount of a private send | Hidden |
| Private balance, after you have sent or received privately | Hidden |
| Which wallets are involved, at every step | **Public** |
| Amounts added and withdrawn | **Public** |
| Positions, trading accounts, backup wallets | **Public** |

So it hides *how much* one trader sends another. It does **not** unlink a trading wallet from a main wallet. Helius' open ring keeps sender and recipient public; only its custom rings hide them.

The private key is made from a wallet signature and stays in the browser. Balances are decrypted there. A backup wallet cannot rescue a private balance. The SDK is an alpha release.

Private positions are on the roadmap and not built.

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

- Isolated margin, up to 10x on SOL and 3x to 5x elsewhere, 5% maintenance margin, 0.1% fee on open and close.
- **Markets:** SOL, JITOSOL, JUP, PYTH, JTO, MSOL, INF, JLP, ORE. Each has its own Pyth feed, leverage limit, open interest cap and pool, so a loss in one cannot drain another. The list is [`lib/markets.json`](lib/markets.json).
- **Counterparty:** each market has its own mock USDC pool. Open interest per side is capped by that pool and by the market's limit.
- **Sending a position** moves its margin, entry price and profit with it. It must be healthy when sent and when accepted.
- **Liquidation** is permissionless and pays the liquidator 0.5% of notional from the margin.

Known limits: no funding rate, full closes only. The admin can change timelock lengths (30 seconds to 7 days); transfers already in progress keep their deadline.

### Prices

Mainnet Pyth prices are relayed to this devnet app by a signed oracle. On a mainnet deployment the program would read Pyth directly.

1. The server (`/api/oracle/price`) reads all tracked Pyth `PriceUpdateV2` accounts on Solana mainnet for each live market (official + community shards listed in `lib/markets.json`), validates each one (owner, discriminator, full Wormhole verification, feed id), and signs the **freshest** valid shard (highest `publish_time`). Cached for 1 second on the server.
2. The client prefetches signed prices every 2 seconds, along with the priority fee hint and a recent blockhash, so pressing Trade sends immediately with no extra price or blockhash round trip (skipping preflight, confirming via server-side `/api/tx/confirm` over Helius devnet WS/polling, with optimistic pending/confirmed/failed UI).
3. The program checks the signer, the market, the feed id, the age (75 seconds at most) and the confidence (1% at most). Entry and exit prices include the confidence interval, against the trader. `programs/solperp/src/oracle.rs` documents the signed bytes.

What to know:

- **You trust the signer.** Whoever holds that key could sign a false price. The admin can replace the key or change the age limit (5 to 120 seconds) with `scripts/set-oracle.ts`, at once and without a timelock.
- **Pyth refreshes these feeds about once a minute**, or on a 0.5% move. With the 75 second limit you can nearly always trade at once. If the price is too old, the app waits for the next one.
- **BTC and ETH use community-maintained Pyth price accounts** (push oracle shard 7), because Pyth [stopped updating its own](https://dev-forum.pyth.network/t/deprecation-notice-push-feeds-solana-november-15th-2026/863) in November 2026. They hold genuine Pyth prices and pass the same checks as the others. If whoever updates them stops, those positions cannot be closed until it resumes.
- **HYPE and RAY are paused.** They are on chain, but nobody keeps a mainnet price account for them fresh. `scripts/scan-feeds.ts` finds and checks such accounts.
- Any signed price under 75 seconds old is valid, so a trader can pick between two recent ones. Fine for devnet, not for real money.
- **Liquidators** use the same public route. Put the signed price in the transaction with `priceInstruction` from `lib/oracle.ts`, before `liquidate`. Use one market per transaction, because feeds refresh at different moments.

### Add a market

One command lists a Pyth feed. It takes the id from Pyth's own catalogue, and refuses feeds that are not being updated on mainnet.

```bash
pnpm tsx scripts/add-market.ts --symbol JTO --leverage 5 --oi-cap 250_000
```

## Mainnet data, devnet trading

**Transactions only ever go to devnet. Everything that is only read comes from mainnet.** The site marks which is which. The one exception is this app's own state (positions, balances, trades), which lives in the devnet program.

| | Network | Source | Cached |
|---|---|---|---|
| Prices | Mainnet | Pyth accounts (freshest valid shard), signed by the server | 1 s |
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

Program tests run the compiled program in LiteSVM with signed prices, so they use the same oracle code as devnet.

**Database.** The server never sends SQL text. It calls one named function per operation (`srv_inbox`, `srv_follow`, …), each gated by `SOLPERP_SUPABASE_SERVER_SECRET`, and every table has row level security with no policies, so the publishable key reaches nothing else. To set up or upgrade a Supabase project, run `supabase/migrations/20261207000000_named_server_functions.sql` in its SQL editor and store the secret's hash once, as that file's header shows. Then deploy the app, then run `20261207000100_drop_srv_exec.sql` to remove the old run-any-SQL function, and `20261207000200_spam_limits_and_nonce_pruning.sql` (per-wallet message limit, no repeated view or follow notifications, old nonces deleted). The API tests run the same migrations in an in-process Postgres.

`SESSION_SECRET` (32+ random bytes, its own value) signs sign-in tokens and image links. The server refuses to issue or accept tokens without it. Rate limits key on Vercel's `x-real-ip`; they are per server instance, so they slow one visitor down rather than enforce an exact global cap.

**Content Security Policy.** `proxy.ts` sends a policy with a fresh nonce on every page: only the app's own nonced scripts run (`'strict-dynamic'`), and the browser may only connect to this app, Coinbase (charts), Pyth and the MagicBlock hosts (`lib/csp.ts`). Pages therefore render per request. It ships as `Content-Security-Policy-Report-Only`; violations are logged by `/api/csp-report` as `csp violation: …` lines. Once those stop, set `CSP_ENFORCE=1` to enforce it. `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` and `Permissions-Policy` are always on (`next.config.ts`).

### Devnet deployment and audit fixes

The program was redeployed under a new id for the December 2026 audit fixes. The old deployment (`76Kd2d…jofKd`) keeps its accounts but the app no longer points at it. After a fresh deploy, run in order: `init-protocol.ts`, `configure-oracles.ts` (Lazer feeds, price ages, ER validator allowlist, PRIVTEST), `set-keeper.ts`.

- **Pyth receiver prices** are accepted for 15 seconds by default (`set_max_price_age`, 5 to 60 per market), and a market never accepts a Pyth price older than the last one it used. Lazer prices in ERs: 10 seconds.
- **Ephemeral rollups:** accounts can only be delegated to validators on the admin's allowlist. Before delegating, a session reserves part of each market's open interest cap and pool on Solana (`reserve_er_capacity`, limited by collateral x max leverage). ER trades are bounded by that reservation and paid only from it; `settle_er_market` returns the rest. So concurrent sessions can never exceed a market's cap or pay out more than its pool.
- **`remove_margin`** reads the market's own price source.
- `tests/audit.test.ts` checks after every step that the vault equals collateral + margins + pools + ER session pools + rescue escrow.

`e2e-er.ts`, `e2e-rescue-er.ts`, `e2e-private.ts` and `e2e-trustless.ts` passed against the new deployment on 2026-12-07. Afterwards the vault matched every account to the unit, counting one keeper Trader that was still delegated to the TEE.

For demos, open the site with `?burner=alice` to get a throwaway wallet stored in the browser. Different names give different wallets. `?burner=off` turns it off. Devnet only.

| Path | What |
|---|---|
| `programs/solperp` | The Anchor program (on-chain name is still `solperp`), on devnet at `6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb` |
| `lib/perp.ts` | Typed client, shared by app, API, tests and scripts |
| `lib/oracle.ts`, `lib/server/oracle.ts` | Signed price format, and the server that signs |
| `lib/server/mainnet.ts` | Everything read from mainnet except prices |
| `lib/shielded.ts`, `app/private` | Private balance |
| `lib/server`, `app/api` | Signature checks, visibility rules, social data |
| `lib/config.ts` | `APP_NAME`, the only place the display name is set |
