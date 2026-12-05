# Stalkit

Crypto perpetuals on Solana **devnet** (SOL, BTC, ETH, HYPE and more), with two things other perp exchanges don't have:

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

## Trading

- Isolated margin, up to 10x on SOL, BTC and ETH and 5x elsewhere, 5% maintenance margin, 0.1% fee on open and close.
- **Markets:** SOL, BTC, ETH, HYPE, JITOSOL, JUP, PYTH, RAY. Each has its own Pyth feed, leverage limit, open interest cap and pool, so a loss in one cannot drain another. The list is [`lib/markets.json`](lib/markets.json).
- **Price:** Pyth's on-chain push feeds. The program checks the owner, the market's feed id, full verification, age and confidence (1% at most). Entry and exit prices include the confidence interval, against the trader. There is no admin price.
- **Price age:** up to **15 minutes**. This is a devnet tradeoff, not real-time pricing. Devnet push feeds refresh about every 5 minutes (we measured one at 250 seconds old), and the first version's 2 minute limit kept rejecting trades.
- **Hourly pairs:** Pyth refreshes JUP, PYTH and RAY only about once an hour on devnet. They can be traded for 15 minutes after each update, and the app says so.
- **Counterparty:** each market has its own mock USDC pool. Open interest per side is capped by that pool and by the market's limit.
- **Sending a position** moves its margin, entry price and profit with it. It must be healthy when sent and when accepted.
- **Liquidation** is permissionless and pays the liquidator 0.5% of notional from the margin.

Known limits: no funding rate, full closes only. Because prices can be minutes old, someone watching a faster source can trade ahead of the pool. A real deployment needs pull updates in the same transaction (Pyth Hermes plus the Solana receiver). That is on the roadmap: Hermes has needed a Pyth API key since August 2026 and this project does not have one. The admin can change timelock lengths (30 seconds to 7 days); transfers already in progress keep their deadline.

### Add a market

One command lists any Pyth feed. It checks the id against Pyth's own catalogue, and refuses feeds that are not being updated on devnet.

```bash
pnpm tsx scripts/add-market.ts --symbol ETH --feed-id 0xff61… --price-feed 42amVS4K… --leverage 10 --oi-cap 1_000_000
```

Most other tokens (XRP, DOGE, SUI and so on) have a Pyth account on devnet that nobody updates, so they are not listed.

## RPC

Devnet RPC is provided by [Helius](https://www.helius.dev) (developer plan). The browser only talks to `/api/rpc`, a small proxy that allows the methods the app needs, limits requests per visitor and adds the API key on the server. Transactions carry a priority fee based on recent fees for the same accounts. Helius' own `getPriorityFeeEstimate` is tried first, but devnet does not support it yet.

Other Helius features in use, all called from the server:

- **Webhook.** Helius calls `/api/helius-webhook` for every transaction of the program. The route checks a shared secret and adds notifications when a position is opened, sent, offered to you, rescued or liquidated. `scripts/helius-webhook.ts` creates it.
- **`getTransactionsForAddress`** gives the activity feed on profiles. Devnet keeps two weeks.
- **DAS `getAssetsByOwner`** gives the wallet holdings on profiles.

Activity and holdings follow the profile's visibility setting in this app. The same data is public on the chain. Not used: Parsed Events (not served on devnet), Sender (its tip accounts are mainnet only) and Parsed Streams (needs an always-open connection, which this serverless app does not have).

## Signatures

Viewing a profile, following, messaging and editing your profile each need a free wallet signature, never a transaction. The server checks the signature, site, age (5 minutes) and a one-time nonce. Signing in gives a 12-hour token that can only read your own notifications and messages, and mark notifications as read.

## Run it

```bash
pnpm install
cp .env.example .env.local      # fill in the database values
pnpm dev

anchor build                    # needed once before the program tests
pnpm test                       # 27 program tests, 22 API tests
scripts/deploy-devnet.sh          # deploy, list the markets, run the rescue story on devnet
```

Program tests run the compiled program in LiteSVM with Pyth-format price accounts, so they use the same oracle code as devnet.

For demos, open the site with `?burner=alice` to get a throwaway wallet stored in the browser. Different names give different wallets. `?burner=off` turns it off. Devnet only.

| Path | What |
|---|---|
| `programs/solperp` | The Anchor program (on-chain name is still `solperp`; program id unchanged) |
| `lib/perp.ts` | Typed client, shared by app, API, tests and scripts |
| `lib/shielded.ts`, `app/private` | Private balance |
| `lib/server`, `app/api` | Signature checks, visibility rules, social data |
| `lib/config.ts` | `APP_NAME`, the only place the display name is set |
