# Stalkit

SOL perpetuals on Solana **devnet**, with two things other perp exchanges don't have:

1. **You can send an open position to another wallet** without closing it.
2. **A backup wallet can rescue your account** if your key is stolen.

Around that sits a small professional network: you choose who can see your profile, and you are told who looked.

Devnet test money only. Built for the Solana Foundation "Perps and Prediction Markets" hackathon by Mateen Abbas.

## What is and is not private

**Positions are not private on-chain.** Solana accounts are public, so anyone can read every position, balance and backup wallet straight from the network. The privacy settings here are enforced by this app and its API: they decide what *this site* shows to whom. Chat messages are stored in the app's database and are not end-to-end encrypted.

Real confidentiality is on the roadmap, through encrypted state such as MagicBlock private ephemeral rollups or Arcium. None of that is built yet.

## Stolen-key rescue

You register a backup wallet, ideally one kept on separate hardware. From then on:

| Someone with your key tries to… | What happens |
|---|---|
| Send a position to another wallet | Waits out a timelock, then the receiver must accept. You or the backup can cancel. |
| Close positions and withdraw the cash | Withdrawals wait out the same timelock. You or the backup can cancel. |
| Replace or remove the backup wallet | Waits out a timelock. The **current** backup stays in charge and can cancel. |
| Send things to the backup wallet | Instant. That only helps you. |

At any moment the backup wallet (or you) can call `rescue_to_backup`, which moves positions and all free collateral to the backup in one transaction. It needs no price and no health check, so a stale oracle cannot block it.

Design choices worth knowing:

- **Withdrawals are timelocked only when a backup is set.** Otherwise a thief would skip the transfer timelock by closing and withdrawing. Accounts without a backup withdraw instantly and have no protection.
- **The first backup is set instantly.** There is nothing to protect yet. Only later changes wait.
- **The backup wallet is fully trusted.** It can take everything, instantly. If *that* key is stolen, nothing here helps.
- **A thief can still trade badly** with your account until you rescue it. They cannot profit from it by trading against you, because the counterparty is a pool priced by Pyth, not an order book or a curve that trades can push around.

## Trading

- Isolated margin, up to 10x, 5% maintenance margin, 0.1% fee on open and close.
- **Price:** Pyth's SOL/USD push feed ([`7UVimffx…jLiE`](https://explorer.solana.com/address/7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE?cluster=devnet)). The program checks the owner, feed id, full verification, age (120 s at most) and confidence (1% at most). Entry and exit prices include the confidence interval, against the trader. There is no admin price.
- **Counterparty:** a pool seeded with 1,000,000 mock USDC. Open interest per side is capped by the pool.
- **Sending a position** moves its margin, entry price and profit with it. It must be healthy when sent and when accepted.
- **Liquidation** is permissionless and pays the liquidator 0.5% of notional from the margin.

Known limits: no funding rate, full closes only, one market. The push feed updates about once a minute, so someone watching a faster price could trade ahead of it. A real deployment needs pull updates in the same transaction. The admin can change timelock lengths (30 seconds to 7 days); transfers already in progress keep their deadline.

## Signatures

Viewing a profile, following, messaging and editing your profile each need a free wallet signature, never a transaction. The server checks the signature, site, age (5 minutes) and a one-time nonce. Signing in gives a 12-hour token that can only read your own notifications and messages, and mark notifications as read.

## Run it

```bash
pnpm install
cp .env.example .env.local      # fill in the database values
pnpm dev

anchor build                    # needed once before the program tests
pnpm test                       # 20 program tests, 16 API tests
scripts/deploy-devnet.sh          # deploy, create the market, run the rescue story on devnet
```

Program tests run the compiled program in LiteSVM with Pyth-format price accounts, so they use the same oracle code as devnet.

For demos, open the site with `?burner=alice` to get a throwaway wallet stored in the browser. Different names give different wallets. `?burner=off` turns it off. Devnet only.

| Path | What |
|---|---|
| `programs/solperp` | The Anchor program (on-chain name is still `solperp`; program id unchanged) |
| `lib/perp.ts` | Typed client, shared by app, API, tests and scripts |
| `lib/server`, `app/api` | Signature checks, visibility rules, social data |
| `lib/config.ts` | `APP_NAME`, the only place the display name is set |
