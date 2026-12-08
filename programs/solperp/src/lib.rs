//! Perps on devnet: isolated-margin positions that are their own accounts, can be handed to
//! another wallet without being closed, and can be rescued to a pre-registered backup wallet.
//!
//! Every market has its own Pyth feed, limits and pool, so one market's losses cannot drain another.
//! All user money sits in one vault. `Trader.collateral`, `Position.margin` and `Market.pool` are
//! ledger entries over it, so: vault balance == sum(collateral) + sum(margin) + sum(pool)
//! + sum(ER session pools: reserved pool + pool delta, per `ErLedger` market slot) + ER rescue escrow.
//!
//! ER sessions never write the shared `Market`. Before a session, `reserve_er_capacity` moves a slice of the
//! market's OI cap and pool into the trader's `ErLedger` on Solana; ER trades are bounded by that slice and
//! winners are paid only from it, and `settle_er_market` hands back whatever is left. So many wallets trading
//! in ERs at once can never exceed the shared cap or be paid more than the pool holds.
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::access_control::structs::PERMISSION_SEED;
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::{commit_accounts, commit_and_undelegate_accounts};

pub mod oracle;
pub mod privacy;
use oracle::Venue;
use privacy::*;

// Audit release (Dec 2026): a fresh devnet program, because Market and ErLedger changed layout. The previous
// deployment (76Kd2d…jofKd) keeps its accounts. The id is also in Anchor.toml and lib/config.ts.
declare_id!("6nF7fT8niGmsKFuKf3jVdf612F4XLQrGponNYi1mNiWb");

pub const BPS: u128 = 10_000;
/// Prices carry 10 decimals so that sub-cent tokens keep their precision.
pub const PRICE_DECIMALS: i32 = 10;
/// size (9 decimals) * price (10 decimals) / this = USD with 6 decimals
pub const NOTIONAL_UNIT: u128 = 10_000_000_000_000;
pub const LIQ_FEE_BPS: u128 = 50; // 0.5% of notional, paid out of the position's margin
/// Borrow fee: every open position pays its market's pool this share of its entry notional per hour, for as long as
/// it is open (0.001% an hour, about 8.8% a year). It needs nothing stored: it is worked out from `opened_at`. It is
/// counted in every health check and taken from the margin on close and liquidation.
pub const BORROW_PER_HOUR: u128 = 1_000;
pub const BORROW_UNIT: u128 = 100_000_000 * 3_600;
/// When the fee started (the upgrade that added it). Positions opened earlier pay only from here.
pub const BORROW_START: i64 = 1_796_688_000;
pub const MIN_MARGIN: u64 = 1_000_000; // 1 mUSDC
pub const FAUCET_AMOUNT: u64 = 1_000_000_000; // 1,000 mUSDC
pub const FAUCET_COOLDOWN: i64 = 600;
/// Seed of the PDA that owns the vault and mint. It is the address of the old single market, whose
/// account data is no longer used.
pub const AUTHORITY: &[u8] = b"market";
pub const MIN_DELAY: i64 = 30;
pub const MAX_DELAY: i64 = 7 * 86_400;
pub const MAX_ER_MARKETS: usize = 8;
/// Seed of the admin-set list of ER validators accounts may be delegated to.
pub const VALIDATORS_SEED: &[u8] = b"validators";
pub const MAX_VALIDATORS: usize = 8;
/// How long a risky admin change waits in a public proposal before anyone may apply it. Changes that can only
/// make things safer for users (shorter price age, longer timelocks, fewer validators) take effect at once.
pub const ADMIN_DELAY: i64 = 86_400;
pub const PROPOSAL_SEED: &[u8] = b"proposal";

#[ephemeral]
#[program]
pub mod solperp {
    use super::*;

    pub fn init_protocol(ctx: Context<InitProtocol>, transfer_delay: i64, backup_delay: i64) -> Result<()> {
        check_delays(transfer_delay, backup_delay)?;
        ctx.accounts.protocol.set_inner(Protocol {
            admin: ctx.accounts.admin.key(),
            mint: ctx.accounts.mint.key(),
            transfer_delay,
            backup_delay,
            market_count: 0,
            authority_bump: ctx.bumps.authority,
            bump: ctx.bumps.protocol,
        });
        Ok(())
    }

    /// Lists any Pyth feed. The feed id and the price source (`oracle_kind`) are fixed for the life of the market:
    /// 0 = PythPull (trustless, every real market), 1 = SignedDemo (server-signed, devnet liquidation demo only).
    /// The pool starts at the OI cap (mock USDC), which is also the most each side can ever hold.
    pub fn add_market(ctx: Context<AddMarket>, index: u16, params: MarketParams, oracle_kind: u8) -> Result<()> {
        let a = ctx.accounts;
        require!(index == a.protocol.market_count, PerpError::BadMarket);
        require!(
            (1..=50).contains(&params.max_leverage)
                && params.maintenance_bps > 0
                && params.max_leverage as u128 * (params.maintenance_bps as u128) < BPS
                && params.fee_bps <= 100
                && params.oi_cap > 0,
            PerpError::BadMarket
        );
        require!(oracle_kind == oracle::KIND_PYTH_PULL || oracle_kind == oracle::KIND_SIGNED_DEMO, PerpError::BadMarket);
        a.protocol.market_count += 1;
        a.market.set_inner(Market {
            index,
            oracle_cfg: MarketOracle { kind: oracle_kind, ..MarketOracle::default() },
            pool: params.oi_cap,
            oi_long: 0,
            oi_short: 0,
            bump: ctx.bumps.market,
            params,
            er_long: 0,
            er_short: 0,
        });
        mint_to(&a.protocol, &a.mint, &a.vault.to_account_info(), &a.authority, &a.token_program, params.oi_cap)
    }

    /// Admin, ONCE per market: the Pyth Lazer feed the MagicBlock oracle publishes for this market inside ERs,
    /// and its exponent (from pyth_lazer_list.json; the account's own exponent field is wrong). Cannot be changed
    /// afterwards, and the market's price source (`oracle_kind`) is never changeable.
    pub fn set_lazer_feed(ctx: Context<SetLazerFeed>, lazer_id: u32, expo: i8) -> Result<()> {
        let c = &mut ctx.accounts.market.oracle_cfg;
        require!(c.kind == oracle::KIND_PYTH_PULL && c.lazer_id == 0, PerpError::BadMarket);
        require!(lazer_id != 0 && (oracle::MIN_EXPO..=0).contains(&(expo as i32)), PerpError::BadMarket);
        c.lazer_id = lazer_id;
        c.lazer_expo = expo;
        c.lazer_bump = oracle::find_lazer_address(lazer_id).1;
        Ok(())
    }

    /// Admin: this market's Pyth price age limit (MIN_PRICE_AGE..=MAX_PRICE_AGE seconds). Shorter is safer for
    /// the pool, so it applies at once; a longer limit (a wider window to pick prices from) waits ADMIN_DELAY
    /// as a `propose_change` proposal.
    pub fn set_max_price_age(ctx: Context<SetLazerFeed>, max_age: u16) -> Result<()> {
        require!((oracle::MIN_PRICE_AGE..=oracle::MAX_PRICE_AGE).contains(&max_age), PerpError::BadMarket);
        require!(max_age as i64 <= oracle::max_age(&ctx.accounts.market), PerpError::NeedsTimelock);
        ctx.accounts.market.oracle_cfg.max_age = max_age;
        Ok(())
    }

    /// Read-only: runs the same price checks a trade would, and returns `(price, conf)` (10 decimals, u64 LE)
    /// as return data. `venue`: 0 = Solana, 1 = ER, 2 = either. For clients/keepers to test a feed by simulation.
    pub fn quote_price(ctx: Context<QuotePrice>, venue: u8) -> Result<()> {
        let a = &ctx.accounts;
        let p = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), now()?, venue_of(venue)?)?;
        let mut out = p.price.to_le_bytes().to_vec();
        out.extend_from_slice(&p.conf.to_le_bytes());
        anchor_lang::solana_program::program::set_return_data(&out);
        Ok(())
    }

    /// Admin: longer user timelocks apply at once; shorter ones weaken a protection, so they wait ADMIN_DELAY as a
    /// `propose_change` proposal. Transfers already in flight keep the deadline they started with.
    pub fn set_delays(ctx: Context<SetDelays>, transfer_delay: i64, backup_delay: i64) -> Result<()> {
        check_delays(transfer_delay, backup_delay)?;
        let p = &ctx.accounts.protocol;
        require!(transfer_delay >= p.transfer_delay && backup_delay >= p.backup_delay, PerpError::NeedsTimelock);
        ctx.accounts.protocol.transfer_delay = transfer_delay;
        ctx.accounts.protocol.backup_delay = backup_delay;
        Ok(())
    }

    /// Sets who may sign prices and how old they may be. Takes effect at once: the admin is trusted here,
    /// and a leaked signer key has to be replaceable immediately.
    pub fn set_oracle(ctx: Context<SetOracle>, signer: Pubkey, max_price_age: i64) -> Result<()> {
        require!(signer != Pubkey::default(), PerpError::BadWallet);
        require!((5..=120).contains(&max_price_age), PerpError::BadAmount);
        ctx.accounts.oracle.set_inner(Oracle { signer, max_price_age, bump: ctx.bumps.oracle });
        Ok(())
    }

    // ---------------------------------------------------------------- Timelocked admin changes

    /// Admin: publishes a change that weakens a protection (or hands over the admin role). Anyone can read the
    /// proposal on chain; it can be applied ADMIN_DELAY later. One pending proposal per kind (and market).
    pub fn propose_change(ctx: Context<ProposeChange>, change: AdminChange) -> Result<()> {
        change.validate()?;
        let ready_at = now()? + ADMIN_DELAY;
        msg!("admin change proposed, ready at {}", ready_at);
        ctx.accounts.proposal.set_inner(Proposal { change, ready_at, bump: ctx.bumps.proposal });
        Ok(())
    }

    /// Admin: withdraws a pending proposal.
    pub fn cancel_change(_ctx: Context<CancelChange>, _key: [u8; 3]) -> Result<()> {
        Ok(())
    }

    /// Permissionless once the delay has passed (the admin role also needs the new admin's signature, so the
    /// role only moves to a key, or multisig, that can sign). Rent goes back to the admin.
    pub fn apply_change(ctx: Context<ApplyChange>, _key: [u8; 3]) -> Result<()> {
        let a = ctx.accounts;
        require!(now()? >= a.proposal.ready_at, PerpError::Timelocked);
        let change = a.proposal.change;
        match change {
            AdminChange::Delays { transfer_delay, backup_delay } => {
                a.protocol.transfer_delay = transfer_delay;
                a.protocol.backup_delay = backup_delay;
            }
            AdminChange::Validators { validators } => a.validator_allowlist.as_mut().ok_or(error!(PerpError::MissingAccount))?.validators = validators,
            AdminChange::Keeper { keeper } => a.privacy_config.as_mut().ok_or(error!(PerpError::MissingAccount))?.keeper = keeper,
            AdminChange::Admin { admin } => {
                require!(a.new_admin.as_ref().is_some_and(|s| s.key() == admin), PerpError::BadWallet);
                a.protocol.admin = admin;
            }
            AdminChange::MaxPriceAge { market, max_age } => {
                let m = a.market.as_mut().ok_or(error!(PerpError::MissingAccount))?;
                require!(m.index == market, PerpError::BadMarket);
                m.oracle_cfg.max_age = max_age;
            }
        }
        Ok(())
    }

    /// Permissionless: anyone may pay to create a trader account for `wallet`, so a backup wallet
    /// that has never used the app can still receive a rescue.
    pub fn init_trader(ctx: Context<InitTrader>) -> Result<()> {
        ctx.accounts.trader.wallet = ctx.accounts.wallet.key();
        ctx.accounts.trader.bump = ctx.bumps.trader;
        Ok(())
    }

    // ---------------------------------------------------------------- collateral

    pub fn faucet(ctx: Context<Faucet>) -> Result<()> {
        let t = now()?;
        let trader = &mut ctx.accounts.trader;
        require!(t >= trader.last_faucet + FAUCET_COOLDOWN, PerpError::FaucetCooldown);
        trader.last_faucet = t;
        let a = ctx.accounts;
        mint_to(&a.protocol, &a.mint, &a.user_token.to_account_info(), &a.authority, &a.token_program, FAUCET_AMOUNT)
    }

    pub fn deposit(ctx: Context<MoveFunds>, amount: u64) -> Result<()> {
        require!(amount > 0, PerpError::BadAmount);
        let a = ctx.accounts;
        token::transfer(
            CpiContext::new(a.token_program.to_account_info(), Transfer {
                from: a.user_token.to_account_info(),
                to: a.vault.to_account_info(),
                authority: a.owner.to_account_info(),
            }),
            amount,
        )?;
        a.trader.collateral += amount;
        Ok(())
    }

    /// Wallets with a backup must announce withdrawals first. Without this, whoever steals the key
    /// could skip the transfer timelock by closing the position and withdrawing the cash.
    pub fn request_withdraw(ctx: Context<OwnerTrader>, amount: u64) -> Result<()> {
        let t = &mut ctx.accounts.trader;
        require!(amount > 0 && amount <= t.collateral, PerpError::BadAmount);
        t.withdraw_amount = amount;
        t.withdraw_ready_at = now()? + ctx.accounts.protocol.transfer_delay;
        Ok(())
    }

    pub fn cancel_withdraw(ctx: Context<OwnerOrBackup>) -> Result<()> {
        ctx.accounts.trader.clear_withdraw();
        Ok(())
    }

    pub fn withdraw(ctx: Context<MoveFunds>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        require!(amount > 0 && amount <= a.trader.collateral, PerpError::BadAmount);
        if a.trader.has_backup() {
            require!(a.trader.withdraw_ready_at != 0 && a.trader.withdraw_amount == amount, PerpError::WithdrawNotRequested);
            require!(now()? >= a.trader.withdraw_ready_at, PerpError::Timelocked);
        }
        a.trader.clear_withdraw();
        a.trader.collateral -= amount;
        let bump = [a.protocol.authority_bump];
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                Transfer { from: a.vault.to_account_info(), to: a.user_token.to_account_info(), authority: a.authority.to_account_info() },
                &[&[AUTHORITY, &bump]],
            ),
            amount,
        )
    }

    // ---------------------------------------------------------------- trading

    /// `size` has 9 decimals. `limit_price` (10 decimals) is the worst acceptable entry; 0 = none.
    pub fn open_position(ctx: Context<OpenPosition>, id: u64, is_long: bool, size: u64, margin: u64, limit_price: u64) -> Result<()> {
        let a = ctx.accounts;
        do_open_position(a.owner.key(), &mut a.market, &mut a.trader, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle), id, is_long, size, margin, limit_price)
    }

    pub fn close_position(ctx: Context<Trade>) -> Result<()> {
        let a = ctx.accounts;
        do_close_position(&mut a.market, &mut a.trader, &a.position, px(&a.price_feed, &a.instructions, &a.oracle))?;
        a.position.close(a.owner.to_account_info())
    }

    /// Partial close: closes `size` (9 decimals, less than the whole position) at the current price, exactly like a
    /// full close of that part, with a proportional share of the margin. The rest stays open with the same entry.
    pub fn reduce_position(ctx: Context<Trade>, size: u64) -> Result<()> {
        let a = ctx.accounts;
        let part = split_off(&a.position, size)?;
        do_close_position(&mut a.market, &mut a.trader, &part, px(&a.price_feed, &a.instructions, &a.oracle))?;
        shrink(&mut a.position, &part);
        Ok(())
    }

    pub fn add_margin(ctx: Context<MarginTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        do_add_margin(&mut a.trader, &mut a.position, amount)
    }

    pub fn remove_margin(ctx: Context<MarginTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        do_remove_margin(&a.market, &mut a.trader, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle), &a.lazer_feed, amount)
    }

    // ---------------------------------------------------------------- agent / session key

    /// Owner approves a delegate key that may ONLY open, close, and adjust margin until `expires_at`.
    /// `max_margin` caps margin per open/add-margin (6 decimals, 0 = unlimited). Replaces any prior session.
    pub fn approve_agent(ctx: Context<ApproveAgent>, delegate: Pubkey, expires_at: i64, max_margin: u64) -> Result<()> {
        require!(delegate != Pubkey::default() && delegate != ctx.accounts.owner.key(), PerpError::BadWallet);
        let t = now()?;
        require!(expires_at > t && expires_at <= t + MAX_DELAY, PerpError::BadExpiry);
        ctx.accounts.agent_session.set_inner(AgentSession {
            owner: ctx.accounts.owner.key(),
            delegate,
            expires_at,
            max_margin,
            bump: ctx.bumps.agent_session,
        });
        Ok(())
    }

    /// Immediately revokes the active session key and refunds its rent to the owner.
    pub fn revoke_agent(_ctx: Context<RevokeAgent>) -> Result<()> {
        Ok(())
    }

    pub fn agent_open_position(ctx: Context<AgentOpenPosition>, id: u64, is_long: bool, size: u64, margin: u64, limit_price: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        if a.agent_session.max_margin > 0 {
            require!(margin <= a.agent_session.max_margin, PerpError::OverSessionLimit);
        }
        do_open_position(a.owner.key(), &mut a.market, &mut a.trader, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle), id, is_long, size, margin, limit_price)
    }

    pub fn agent_close_position(ctx: Context<AgentTrade>) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        do_close_position(&mut a.market, &mut a.trader, &a.position, px(&a.price_feed, &a.instructions, &a.oracle))?;
        a.position.close(a.delegate.to_account_info())
    }

    pub fn agent_reduce_position(ctx: Context<AgentTrade>, size: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        let part = split_off(&a.position, size)?;
        do_close_position(&mut a.market, &mut a.trader, &part, px(&a.price_feed, &a.instructions, &a.oracle))?;
        shrink(&mut a.position, &part);
        Ok(())
    }

    pub fn agent_add_margin(ctx: Context<AgentMarginTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        if a.agent_session.max_margin > 0 {
            require!(amount <= a.agent_session.max_margin, PerpError::OverSessionLimit);
        }
        do_add_margin(&mut a.trader, &mut a.position, amount)
    }

    pub fn agent_remove_margin(ctx: Context<AgentMarginTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        do_remove_margin(&a.market, &mut a.trader, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle), &a.lazer_feed, amount)
    }

    /// Permissionless. Whatever is left after loss and fee goes back to the position owner.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.position.size > 0, PerpError::BadAmount);
        let t = now()?;
        let p = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), t, Venue::L1)?;
        oracle::mark_used(&mut a.market, &p);
        let price = p.price;
        require!(!a.position.is_healthy(price, &a.market, t), PerpError::Healthy);
        let (borrow, left) = a.position.take_borrow(t);
        let fee = liq_fee(&a.position, price, left);
        a.market.pool += borrow;
        let payout = settle(&mut a.market, &a.position, price, left - fee);
        a.trader.collateral += payout;
        a.liquidator_trader.collateral += fee;
        Ok(())
    }

    // ---------------------------------------------------------------- send a position

    /// To the registered backup: instant. To anyone else: timelock, then the receiver must accept.
    pub fn propose_transfer(ctx: Context<ProposeTransfer>, new_owner: Pubkey) -> Result<()> {
        let a = ctx.accounts;
        // A private slot never changes hands: the receiver is not a member of its permission and could not see
        // or accept it, and the slot only leaves the TEE once it is empty. Close it, or exit and send on Solana.
        require!(!is_private_slot(&a.position.to_account_info()), PerpError::PrivateNoTransfer);
        require!(a.position.size > 0, PerpError::BadAmount);
        require!(new_owner != a.owner.key() && new_owner != Pubkey::default(), PerpError::BadWallet);
        if new_owner == a.trader.backup {
            a.position.give_to(new_owner);
            return Ok(());
        }
        let t = now()?;
        // Health gate only (no payout is priced). Either source: inside an ER the cloned Pyth account is often
        // older than its limit, so the client passes the market's Lazer feed there.
        let price = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), t, Venue::Any)?.price;
        require!(a.position.is_healthy(price, &a.market, t), PerpError::Unhealthy);
        a.position.pending_owner = new_owner;
        a.position.transfer_ready_at = t + a.protocol.transfer_delay;
        Ok(())
    }

    pub fn accept_transfer(ctx: Context<AcceptTransfer>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.position.size > 0, PerpError::BadAmount);
        let t = now()?;
        require!(t >= a.position.transfer_ready_at, PerpError::Timelocked);
        let price = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), t, Venue::Any)?.price;
        require!(a.position.is_healthy(price, &a.market, t), PerpError::Unhealthy);
        a.position.give_to(a.receiver.key());
        Ok(())
    }

    /// Owner, owner's backup wallet, or the receiver (declining).
    pub fn cancel_transfer(ctx: Context<CancelTransfer>) -> Result<()> {
        let a = ctx.accounts;
        let who = a.caller.key();
        require!(a.position.size > 0 && a.position.is_pending(), PerpError::NothingPending);
        require!(a.trader.controlled_by(who) || who == a.position.pending_owner, PerpError::Unauthorized);
        let owner = a.position.owner;
        a.position.give_to(owner);
        Ok(())
    }

    // ---------------------------------------------------------------- backup wallet & rescue

    /// The first backup is instant. Any later change (including removal, by passing the default
    /// key) waits out a timelock during which the *current* backup can cancel it or rescue.
    pub fn set_backup(ctx: Context<OwnerTrader>, new_backup: Pubkey) -> Result<()> {
        let t = &mut ctx.accounts.trader;
        require!(new_backup != t.wallet && new_backup != t.backup, PerpError::BadWallet);
        if t.has_backup() {
            t.pending_backup = new_backup;
            t.backup_ready_at = now()? + ctx.accounts.protocol.backup_delay;
        } else {
            t.backup = new_backup;
            // A withdrawal announced before there was a backup must not count as announced.
            t.clear_withdraw();
        }
        Ok(())
    }

    pub fn finalize_backup(ctx: Context<OwnerTrader>) -> Result<()> {
        let t = &mut ctx.accounts.trader;
        require!(t.backup_ready_at != 0, PerpError::NothingPending);
        require!(now()? >= t.backup_ready_at, PerpError::Timelocked);
        t.backup = t.pending_backup;
        t.clear_backup_change();
        Ok(())
    }

    pub fn cancel_backup_change(ctx: Context<OwnerOrBackup>) -> Result<()> {
        ctx.accounts.trader.clear_backup_change();
        Ok(())
    }

    /// Instantly move positions (passed as remaining accounts) and optionally all free collateral
    /// to the backup wallet. Callable by the owner or the backup. Deliberately needs no oracle and
    /// no health check, so nothing can block a rescue; liquidation still applies to the new owner.
    pub fn rescue_to_backup<'info>(ctx: Context<'_, '_, 'info, 'info, Rescue<'info>>, with_collateral: bool) -> Result<()> {
        let backup = ctx.accounts.trader.backup;
        let victim = ctx.accounts.trader.wallet;
        for ai in ctx.remaining_accounts {
            let mut p: Account<Position> = Account::try_from(ai)?;
            if p.size == 0 {
                continue;
            }
            require_keys_eq!(p.owner, victim, PerpError::Unauthorized);
            p.give_to(backup);
            p.exit(&crate::ID)?;
        }
        if with_collateral {
            let t = &mut ctx.accounts.trader;
            let amount = t.collateral;
            t.collateral = 0;
            t.clear_withdraw();
            ctx.accounts.backup_trader.collateral += amount;
        }
        Ok(())
    }

    // ---------------------------------------------------------------- MagicBlock Ephemeral Rollups

    /// Initializes the per-user ER ledger PDA (once per wallet, on L1).
    /// Keeps shared `Market` accounts on L1 while tracking per-user pool/OI deltas during ER sessions.
    pub fn init_er_ledger(ctx: Context<InitErLedger>) -> Result<()> {
        let l = &mut ctx.accounts.er_ledger;
        if l.owner == Pubkey::default() {
            l.owner = ctx.accounts.owner.key();
            l.bump = ctx.bumps.er_ledger;
        }
        Ok(())
    }

    /// Pre-allocates a reusable empty `Position` PDA slot on L1 so it can be delegated to the ER
    /// and opened/closed repeatedly at ~10 ms without L1 account creation.
    pub fn init_position_slot(ctx: Context<InitPositionSlot>, id: u64) -> Result<()> {
        let p = &mut ctx.accounts.position;
        if p.owner == Pubkey::default() {
            p.owner = ctx.accounts.owner.key();
            p.id = id;
            p.size = 0;
            p.market = Pubkey::default();
        }
        Ok(())
    }

    /// Delegates a per-user PDA to a MagicBlock ER validator:
    /// kind 0 = Trader, kind 1 = ErLedger, kind 2 = Position(id).
    pub fn delegate_account(ctx: Context<DelegateAccount>, kind: u8, id: u64, validator: Option<Pubkey>) -> Result<()> {
        ctx.accounts.validator_allowlist.check(validator)?;
        let owner = ctx.accounts.owner.key();
        let cfg = DelegateConfig { validator, ..Default::default() };
        match kind {
            0 => ctx.accounts.delegate_pda(&ctx.accounts.owner, &[b"trader", owner.as_ref()], cfg)?,
            1 => ctx.accounts.delegate_pda(&ctx.accounts.owner, &[b"er_ledger", owner.as_ref()], cfg)?,
            2 => {
                let id_bytes = id.to_le_bytes();
                ctx.accounts.delegate_pda(&ctx.accounts.owner, &[b"position", owner.as_ref(), &id_bytes], cfg)?;
            }
            _ => return Err(error!(PerpError::BadAmount)),
        }
        Ok(())
    }

    /// Opens a position inside the ER using a pre-allocated delegated `Position` slot.
    /// Supports both direct owner signing and approved session-key (`agent_session`) signing.
    /// Shared `Market` stays read-only on L1; pool/OI deltas accumulate in per-user `ErLedger`.
    pub fn er_open_position(ctx: Context<ErOpenPosition>, id: u64, is_long: bool, size: u64, margin: u64, limit_price: u64) -> Result<()> {
        let a = ctx.accounts;
        if a.signer.key() != a.owner.key() {
            let s = a.agent_session.as_ref().ok_or(error!(PerpError::Unauthorized))?;
            let (expected, _) = Pubkey::find_program_address(&[b"agent", a.owner.key().as_ref()], &crate::ID);
            require_keys_eq!(s.key(), expected, PerpError::Unauthorized);
            s.check(a.owner.key(), a.signer.key(), now()?)?;
            if s.max_margin > 0 {
                require!(margin <= s.max_margin, PerpError::OverSessionLimit);
            }
        }
        do_er_open_position(a.owner.key(), &a.market, &mut a.trader, &mut a.er_ledger, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle), id, is_long, size, margin, limit_price)
    }

    /// Closes a position inside the ER (owner or approved session key) and clears the slot for reuse.
    pub fn er_close_position(ctx: Context<ErTrade>) -> Result<()> {
        let a = ctx.accounts;
        if a.signer.key() != a.owner.key() {
            let s = a.agent_session.as_ref().ok_or(error!(PerpError::Unauthorized))?;
            let (expected, _) = Pubkey::find_program_address(&[b"agent", a.owner.key().as_ref()], &crate::ID);
            require_keys_eq!(s.key(), expected, PerpError::Unauthorized);
            s.check(a.owner.key(), a.signer.key(), now()?)?;
        }
        do_er_close_position(&a.market, &mut a.trader, &mut a.er_ledger, &mut a.position, px(&a.price_feed, &a.instructions, &a.oracle))
    }

    /// Partial close inside the ER (owner or approved session key); see `reduce_position`.
    pub fn er_reduce_position(ctx: Context<ErTrade>, size: u64) -> Result<()> {
        let a = ctx.accounts;
        check_signer(a.signer.key(), a.owner.key(), a.agent_session.as_deref())?;
        let part = split_off(&a.position, size)?;
        er_settle(&a.market, &mut a.trader, &mut a.er_ledger, &part, px(&a.price_feed, &a.instructions, &a.oracle))?;
        shrink(&mut a.position, &part);
        Ok(())
    }

    /// Commits (and optionally undelegates) `trader`, `er_ledger`, and any delegated `Position` PDAs
    /// in `remaining_accounts`. Owner or backup may commit or undelegate; an approved session key may
    /// commit snapshots only (`undelegate == false`).
    pub fn commit_er<'info>(ctx: Context<'_, '_, 'info, 'info, CommitEr<'info>>, undelegate: bool) -> Result<()> {
        let caller_key = ctx.accounts.caller.key();
        if !ctx.accounts.trader.controlled_by(caller_key) {
            require!(!undelegate, PerpError::Unauthorized);
            let s = ctx.accounts.agent_session.as_ref().ok_or(error!(PerpError::Unauthorized))?;
            let (expected, _) = Pubkey::find_program_address(&[b"agent", ctx.accounts.trader.wallet.as_ref()], &crate::ID);
            require_keys_eq!(s.key(), expected, PerpError::Unauthorized);
            s.check(ctx.accounts.trader.wallet, caller_key, now()?)?;
        }
        if is_private_session(&ctx.accounts.ledger_permission) {
            // Private mode never snapshots to Solana, and only leaves once every position is closed,
            // so no size, side, entry or margin ever reaches the base layer.
            require!(undelegate, PerpError::PrivateSession);
            require!(ctx.accounts.er_ledger.deltas.iter().all(|d| d.oi_long_delta == 0 && d.oi_short_delta == 0), PerpError::PrivatePositionOpen);
        }
        let wallet = ctx.accounts.trader.wallet;
        for ai in ctx.remaining_accounts {
            // Only this trader's own positions ride along: anything else (another wallet's position, trader or
            // ledger) would be committed or pulled out of the rollup by someone who does not own it.
            let p: Account<Position> = Account::try_from(ai)?;
            require_keys_eq!(p.owner, wallet, PerpError::Unauthorized);
            if is_private_slot(ai) {
                let mut p = p;
                require!(p.size == 0, PerpError::PrivatePositionOpen);
                require!(undelegate, PerpError::PrivateSession);
                // Forget the owner before the slot goes back to Solana, so it does not link to the wallet.
                p.owner = Pubkey::default();
                p.exit(&crate::ID)?;
            }
        }
        if undelegate {
            ctx.accounts.trader.exit(&crate::ID)?;
            ctx.accounts.er_ledger.exit(&crate::ID)?;
        }
        let trader_ai = ctx.accounts.trader.to_account_info();
        let ledger_ai = ctx.accounts.er_ledger.to_account_info();
        let mut accounts: Vec<&AccountInfo> = Vec::with_capacity(2 + ctx.remaining_accounts.len());
        accounts.push(&trader_ai);
        accounts.push(&ledger_ai);
        for ai in ctx.remaining_accounts {
            accounts.push(ai);
        }
        if undelegate {
            commit_and_undelegate_accounts(&ctx.accounts.caller, accounts, &ctx.accounts.magic_context, &ctx.accounts.magic_program, None)?;
        } else {
            commit_accounts(&ctx.accounts.caller, accounts, &ctx.accounts.magic_context, &ctx.accounts.magic_program, None)?;
        }
        Ok(())
    }

    /// Commits and undelegates a single delegated `Position` owned by `caller` (e.g., after accepting a transfer in ER).
    pub fn undelegate_position(ctx: Context<UndelegatePosition>) -> Result<()> {
        if is_private_slot(&ctx.accounts.position.to_account_info()) {
            require!(ctx.accounts.position.size == 0, PerpError::PrivatePositionOpen);
            ctx.accounts.position.owner = Pubkey::default();
        }
        ctx.accounts.position.exit(&crate::ID)?;
        let pos_ai = ctx.accounts.position.to_account_info();
        commit_and_undelegate_accounts(&ctx.accounts.caller, vec![&pos_ai], &ctx.accounts.magic_context, &ctx.accounts.magic_program, None)?;
        Ok(())
    }

    /// Mid-session backup rescue inside the ER. Works even when `backup_trader` is NOT delegated (or not yet initialized).
    /// Immediately reassigns all open positions to `backup`, locks/zeroes victim `trader.collateral` into
    /// `er_ledger.pending_rescue_collateral`, and calls `commit_and_undelegate_accounts` on `[trader, er_ledger, ...positions]`
    /// so the attacker is locked out immediately and `backup` can claim the collateral on L1 via `claim_er_rescue`.
    pub fn rescue_in_er<'info>(ctx: Context<'_, '_, 'info, 'info, RescueInEr<'info>>, with_collateral: bool) -> Result<()> {
        let backup = ctx.accounts.trader.backup;
        let victim = ctx.accounts.trader.wallet;
        for ai in ctx.remaining_accounts {
            let mut p: Account<Position> = Account::try_from(ai)?;
            if p.size > 0 {
                require_keys_eq!(p.owner, victim, PerpError::Unauthorized);
                p.give_to(backup);
                p.exit(&crate::ID)?;
            } else {
                require!(p.owner == victim || p.owner == Pubkey::default(), PerpError::Unauthorized);
                if is_private_slot(ai) {
                    p.owner = Pubkey::default();
                    p.exit(&crate::ID)?;
                }
            }
        }
        if with_collateral {
            let t = &mut ctx.accounts.trader;
            let amount = t.collateral;
            t.collateral = 0;
            t.clear_withdraw();
            let l = &mut ctx.accounts.er_ledger;
            l.pending_rescue_collateral = l.pending_rescue_collateral.checked_add(amount).ok_or(PerpError::BadAmount)?;
            l.pending_rescue_to = backup;
        }
        ctx.accounts.trader.exit(&crate::ID)?;
        ctx.accounts.er_ledger.exit(&crate::ID)?;
        let trader_ai = ctx.accounts.trader.to_account_info();
        let ledger_ai = ctx.accounts.er_ledger.to_account_info();
        let mut accounts: Vec<&AccountInfo> = Vec::with_capacity(2 + ctx.remaining_accounts.len());
        accounts.push(&trader_ai);
        accounts.push(&ledger_ai);
        for ai in ctx.remaining_accounts {
            accounts.push(ai);
        }
        commit_and_undelegate_accounts(&ctx.accounts.caller, accounts, &ctx.accounts.magic_context, &ctx.accounts.magic_program, None)?;
        Ok(())
    }

    /// Permissionless on L1 once `er_ledger` is undelegated: credits `pending_rescue_collateral` to `backup_trader`.
    pub fn claim_er_rescue(ctx: Context<ClaimErRescue>) -> Result<()> {
        let l = &mut ctx.accounts.er_ledger;
        require!(l.pending_rescue_collateral > 0 && l.pending_rescue_to != Pubkey::default(), PerpError::NothingToClaim);
        require_keys_eq!(ctx.accounts.backup_trader.wallet, l.pending_rescue_to, PerpError::Unauthorized);
        let amount = l.pending_rescue_collateral;
        l.pending_rescue_collateral = 0;
        l.pending_rescue_to = Pubkey::default();
        ctx.accounts.backup_trader.collateral = ctx.accounts.backup_trader.collateral.checked_add(amount).ok_or(PerpError::BadAmount)?;
        Ok(())
    }

    /// L1, owner only, while the ErLedger is on Solana (before delegating it): moves `long` / `short` of the
    /// market's OI cap, and pool to back them (the larger of the two), into this wallet's ER session. ER opens
    /// on this market are bounded by it and ER winners are paid from it; `settle_er_market` returns the rest.
    /// The total reserved per side is limited by free collateral x max leverage, like an L1 open, and the
    /// pool left behind must still cover every Solana position (same rule as `open_position`).
    pub fn reserve_er_capacity(ctx: Context<ReserveEr>, long: u64, short: u64) -> Result<()> {
        require!(long > 0 || short > 0, PerpError::BadAmount);
        let m = &mut ctx.accounts.market;
        let d = ctx.accounts.er_ledger.delta_mut(m.key())?;
        d.reserved_long = d.reserved_long.checked_add(long).ok_or(PerpError::BadAmount)?;
        d.reserved_short = d.reserved_short.checked_add(short).ok_or(PerpError::BadAmount)?;
        let want = d.reserved_long.max(d.reserved_short);
        require!(want as u128 <= ctx.accounts.trader.collateral as u128 * m.params.max_leverage as u128, PerpError::NotEnoughCollateral);
        let add_pool = want.saturating_sub(d.reserved_pool);
        d.reserved_pool = want;
        m.pool = m.pool.checked_sub(add_pool).ok_or(PerpError::PoolFull)?;
        m.oi_long = m.oi_long.checked_add(long).ok_or(PerpError::BadAmount)?;
        m.oi_short = m.oi_short.checked_add(short).ok_or(PerpError::BadAmount)?;
        m.er_long += long;
        m.er_short += short;
        require!(m.oi_long <= m.params.oi_cap && m.oi_short <= m.params.oi_cap && m.solana_oi_covered(), PerpError::PoolFull);
        Ok(())
    }

    /// Permissionless on L1 once `er_ledger` is undelegated: settles per-user ER pool/OI deltas into the shared `Market`.
    pub fn settle_er_market(ctx: Context<SettleErMarket>) -> Result<()> {
        let m = &mut ctx.accounts.market;
        let market_key = m.key();
        let l = &mut ctx.accounts.er_ledger;
        if let Some(d) = l.deltas.iter_mut().find(|d| d.market == market_key) {
            // The session pool goes back whole (never negative: ER payouts are bounded by it). The reservation
            // leaves the OI totals and the positions still open take its place. Market OI always equals
            // open positions + sum(reserved - session OI) over unsettled ledgers, each term >= 0, so none of this
            // can underflow; checked math turns any accounting bug into a failed settle, not a hidden shortfall.
            m.pool = add_signed(m.pool, d.session_pool())?;
            m.oi_long = add_signed(m.oi_long, d.oi_long_delta as i128 - d.reserved_long as i128)?;
            m.oi_short = add_signed(m.oi_short, d.oi_short_delta as i128 - d.reserved_short as i128)?;
            m.er_long = m.er_long.checked_sub(d.reserved_long).ok_or(PerpError::BadAmount)?;
            m.er_short = m.er_short.checked_sub(d.reserved_short).ok_or(PerpError::BadAmount)?;
            *d = MarketDelta::default();
        }
        Ok(())
    }

    // ---------------------------------------------------------------- Private mode (MagicBlock TEE)

    /// Admin: the ER validators accounts may be delegated to (at most MAX_VALIDATORS; replaces the list).
    /// Without it, whoever holds a stolen key could delegate the Trader and Positions to a validator that never
    /// runs or gives them back, so neither `rescue_to_backup` (Solana) nor `rescue_in_er` could reach them.
    /// The first list applies at once, and so does removing validators; adding one waits ADMIN_DELAY as a
    /// `propose_change` proposal, so users can leave before a validator they do not trust is approved.
    pub fn set_validators(ctx: Context<SetValidators>, validators: Vec<Pubkey>) -> Result<()> {
        require!(validators.len() <= MAX_VALIDATORS && !validators.contains(&Pubkey::default()), PerpError::BadWallet);
        let current = &ctx.accounts.validator_allowlist;
        let first = current.validators.iter().all(|v| *v == Pubkey::default());
        require!(first || validators.iter().all(|v| current.validators.contains(v)), PerpError::NeedsTimelock);
        let mut list = [Pubkey::default(); MAX_VALIDATORS];
        list[..validators.len()].copy_from_slice(&validators);
        ctx.accounts.validator_allowlist.set_inner(ValidatorAllowlist { validators: list, bump: ctx.bumps.validator_allowlist });
        Ok(())
    }

    /// Admin: the keeper is a member of every private account, so it can see and liquidate positions. Only the
    /// first keeper is set here; replacing it (a new wallet that sees new private accounts) waits ADMIN_DELAY.
    pub fn set_keeper(ctx: Context<SetKeeper>, keeper: Pubkey) -> Result<()> {
        require!(keeper != Pubkey::default(), PerpError::BadWallet);
        require!(ctx.accounts.privacy_config.keeper == Pubkey::default(), PerpError::NeedsTimelock);
        ctx.accounts.privacy_config.set_inner(PrivacyConfig { keeper, bump: ctx.bumps.privacy_config });
        Ok(())
    }

    /// L1: creates an empty private Position slot at `[b"ppos", seed]`, `seed = sha256(owner || nonce)`.
    /// Any wallet may pay (the app uses the session key), so the owner's wallet never touches it on L1.
    pub fn init_private_slot(ctx: Context<InitPrivateSlot>, seed: [u8; 32]) -> Result<()> {
        write_trailer(&ctx.accounts.position.to_account_info(), &seed, ctx.bumps.position)
    }

    /// L1: tops the Trader (kind 0) or ErLedger (kind 1) up with the permission rent, then delegates it.
    pub fn delegate_private_account(ctx: Context<DelegateAccount>, kind: u8, validator: Option<Pubkey>) -> Result<()> {
        ctx.accounts.validator_allowlist.check(validator)?;
        let owner = ctx.accounts.owner.key();
        top_up(&ctx.accounts.owner, &ctx.accounts.pda, &ctx.accounts.system_program)?;
        let cfg = DelegateConfig { validator, ..Default::default() };
        match kind {
            0 => ctx.accounts.delegate_pda(&ctx.accounts.owner, &[b"trader", owner.as_ref()], cfg)?,
            1 => ctx.accounts.delegate_pda(&ctx.accounts.owner, &[b"er_ledger", owner.as_ref()], cfg)?,
            _ => return Err(error!(PerpError::BadAmount)),
        }
        Ok(())
    }

    /// L1: tops a private slot up with the permission rent, then delegates it. Any wallet may pay.
    pub fn delegate_private_slot(ctx: Context<DelegatePrivateSlot>, seed: [u8; 32], validator: Option<Pubkey>) -> Result<()> {
        ctx.accounts.validator_allowlist.check(validator)?;
        top_up(&ctx.accounts.payer, &ctx.accounts.pda, &ctx.accounts.system_program)?;
        let cfg = DelegateConfig { validator, ..Default::default() };
        ctx.accounts.delegate_pda(&ctx.accounts.payer, &[PRIVATE_SLOT_SEED, &seed], cfg)?;
        Ok(())
    }

    /// ER: the owner (or their session key) proves `sha256(owner || nonce) == seed` and takes the slot.
    /// Run it in the same transaction as `er_set_privacy` so the slot is never readable while owned.
    pub fn er_claim_private_slot(ctx: Context<ErClaimPrivateSlot>, nonce: [u8; 32]) -> Result<()> {
        let a = ctx.accounts;
        check_signer(a.signer.key(), a.owner.key(), a.agent_session.as_deref())?;
        let (seed, _) = private_slot_seed(&a.position.to_account_info()).ok_or(error!(PerpError::BadPrivateSlot))?;
        require!(slot_seed(&a.owner.key(), &nonce) == seed, PerpError::Unauthorized);
        require!(a.position.owner == Pubkey::default() || a.position.owner == a.owner.key(), PerpError::Unauthorized);
        a.position.owner = a.owner.key();
        Ok(())
    }

    /// ER: creates (private) or rewrites the permission of each `(account, permission)` pair in
    /// `remaining_accounts`: the owner's Trader, ErLedger and claimed private slots. Members are
    /// rebuilt every time: owner + backup + keeper + session key + `viewers` (max 8).
    pub fn er_set_privacy<'info>(ctx: Context<'_, '_, 'info, 'info, ErSetPrivacy<'info>>, viewers: Vec<Pubkey>) -> Result<()> {
        let a = &ctx.accounts;
        let owner = a.owner.key();
        check_signer(a.signer.key(), owner, a.agent_session.as_deref())?;
        let agent = a.agent_session.as_ref().filter(|s| s.owner == owner && now().map(|t| t < s.expires_at).unwrap_or(false)).map(|s| s.delegate);
        let members = build_members(&a.trader, a.privacy_config.keeper, agent, &viewers)?;
        require!(ctx.remaining_accounts.len() % 2 == 0, PerpError::BadPermission);
        let programs = PermissionPrograms {
            permission_program: &a.permission_program.to_account_info(),
            vault: &a.ephemeral_vault.to_account_info(),
            magic_program: &a.magic_program.to_account_info(),
        };
        let trader_key = a.trader.key();
        for pair in ctx.remaining_accounts.chunks(2) {
            let (target, permission) = (&pair[0], &pair[1]);
            match classify(target, &owner, &trader_key)? {
                Target::Trader => upsert_permission(target, permission, &programs, &[b"trader", owner.as_ref(), &[a.trader.bump]], members.clone())?,
                Target::Ledger(bump) => upsert_permission(target, permission, &programs, &[b"er_ledger", owner.as_ref(), &[bump]], members.clone())?,
                Target::Slot(seed, bump) => upsert_permission(target, permission, &programs, &[PRIVATE_SLOT_SEED, &seed, &[bump]], members.clone())?,
            }
        }
        Ok(())
    }

    /// ER liquidation, for positions that live in a (private) ER session. Permissionless: any wallet whose
    /// Trader is delegated to the same ER can call it and receives the liquidation fee in that Trader, exactly
    /// as `liquidate` does on Solana (same price checks, same health math, same fee).
    ///
    /// Blind liquidation of private slots: a non-member cannot read a private slot, so it does not know the
    /// slot's owner or market. It may still try (slot, owner, market) guesses. Every "no" (empty slot, other
    /// owner, other market, healthy) fails with the SAME error `NotLiquidatable`, so a failed guess reveals
    /// only one bit to the caller: "not liquidatable with these accounts".
    pub fn er_liquidate(ctx: Context<ErLiquidate>) -> Result<()> {
        let a = ctx.accounts;
        let t = now()?;
        let price = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), t, Venue::Er)?.price;
        let p = &a.position;
        require!(p.size > 0 && p.owner == a.owner.key() && p.market == a.market.key() && !p.is_healthy(price, &a.market, t), PerpError::NotLiquidatable);
        // The borrow fee stays in the session pool: it is part of margin - payout - fee below.
        let (_, after_borrow) = p.take_borrow(t);
        let fee = liq_fee(p, price, after_borrow);
        let eff_pool = a.er_ledger.delta_of(a.market.key()).session_pool().max(0) as u64;
        let pnl = p.pnl(price);
        let left = after_borrow - fee;
        let payout = if pnl >= 0 {
            left + (pnl as u128).min(eff_pool as u128) as u64
        } else {
            left - pnl.unsigned_abs().min(left as u128) as u64
        };
        let entry_notional = notional(p.size, p.entry_price) as u64;
        // The pool keeps margin - payout - fee; the fee leaves the session in the liquidator's Trader.
        a.er_ledger.record_close(a.market.key(), p.margin - fee, payout, p.is_long, entry_notional)?;
        a.trader.collateral += payout;
        a.liquidator_trader.collateral += fee;
        a.position.clear_slot();
        Ok(())
    }

    /// Returns ONE byte of return data (1 = liquidatable now, 0 = not) for `position` at `market`'s trustless
    /// price, using exactly `er_liquidate`'s rule. Needs no owner. 0 for an empty slot or another market.
    pub fn is_liquidatable(ctx: Context<IsLiquidatable>) -> Result<()> {
        let a = &ctx.accounts;
        let t = now()?;
        let price = oracle::read_price(&a.market, &a.price_feed, (&a.instructions, &a.oracle), t, Venue::Any)?.price;
        let p = &a.position;
        let yes = p.size > 0 && p.market == a.market.key() && !p.is_healthy(price, &a.market, t);
        anchor_lang::solana_program::program::set_return_data(&[yes as u8]);
        Ok(())
    }
}

// -------------------------------------------------------------------- helpers

/// Where a price may come from in this instruction: the feed account (PythPull markets) or the signed
/// Ed25519 instruction + Oracle account (SignedDemo market only).
pub struct PriceSrc<'a, 'info> {
    feed: &'a AccountInfo<'info>,
    instructions: &'a AccountInfo<'info>,
    oracle: &'a Account<'info, Oracle>,
}
impl PriceSrc<'_, '_> {
    fn read(&self, market: &Account<Market>, t: i64, venue: Venue) -> Result<oracle::Price> {
        oracle::read_price(market, self.feed, (self.instructions, self.oracle), t, venue)
    }
}
fn px<'a, 'info>(feed: &'a UncheckedAccount<'info>, instructions: &'a AccountInfo<'info>, oracle: &'a Account<'info, Oracle>) -> PriceSrc<'a, 'info> {
    PriceSrc { feed: feed.as_ref(), instructions, oracle }
}
fn venue_of(v: u8) -> Result<Venue> {
    Ok(match v { 0 => Venue::L1, 1 => Venue::Er, 2 => Venue::Any, _ => return err!(PerpError::BadAmount) })
}
/// 0.5% of notional at the liquidation price, capped by what is left of the margin after the borrow fee.
/// Same on Solana and in the ER.
fn liq_fee(p: &Position, price: u64, left: u64) -> u64 {
    (bps(notional(p.size, price), LIQ_FEE_BPS) as u64).min(left)
}

fn do_open_position<'info>(
    owner: Pubkey,
    market: &mut Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &mut Account<'info, Position>,
    src: PriceSrc<'_, 'info>,
    id: u64,
    is_long: bool,
    size: u64,
    margin: u64,
    limit_price: u64,
) -> Result<()> {
    let t = now()?;
    let p = src.read(market, t, Venue::L1)?;
    oracle::mark_used(market, &p);
    let entry = p.exec(is_long);
    require!(limit_price == 0 || (is_long && entry <= limit_price) || (!is_long && entry >= limit_price), PerpError::Slippage);
    let notional = notional(size, entry);
    require!(size > 0 && margin >= MIN_MARGIN, PerpError::BadAmount);
    require!(notional <= margin as u128 * market.params.max_leverage as u128, PerpError::TooMuchLeverage);

    let fee = bps(notional, market.params.fee_bps as u128) as u64;
    let cost = margin.checked_add(fee).ok_or(PerpError::BadAmount)?;
    trader.collateral = trader.collateral.checked_sub(cost).ok_or(PerpError::NotEnoughCollateral)?;

    market.pool += fee;
    let oi = if is_long { &mut market.oi_long } else { &mut market.oi_short };
    *oi += notional as u64;
    // Each side is also capped by this market's own pool, so payouts are covered until the price doubles.
    // (ER reservations count against the cap but bring their own pool.)
    require!(*oi <= market.params.oi_cap && market.solana_oi_covered(), PerpError::PoolFull);

    position.set_inner(Position {
        owner,
        pending_owner: Pubkey::default(),
        market: market.key(),
        id,
        size,
        entry_price: entry,
        margin,
        opened_at: t,
        transfer_ready_at: 0,
        is_long,
    });
    Ok(())
}

/// The part of `p` a partial close of `size` takes: same entry, side and open time (so its borrow fee is its share
/// of the whole), and the same share of the margin, rounded down. The rest must stay at least `MIN_MARGIN`, and a
/// position waiting for a transfer cannot shrink (the receiver must get what they were shown).
fn split_off(p: &Position, size: u64) -> Result<Position> {
    require!(size > 0 && size < p.size, PerpError::BadAmount);
    require!(!p.is_pending(), PerpError::TransferPending);
    let margin = (p.margin as u128 * size as u128 / p.size as u128) as u64;
    require!(p.margin - margin >= MIN_MARGIN, PerpError::BadAmount);
    Ok(Position { size, margin, ..p.clone() })
}
/// What is left after `part` was closed.
fn shrink(p: &mut Position, part: &Position) {
    p.size -= part.size;
    p.margin -= part.margin;
}

fn do_close_position<'info>(
    market: &mut Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &Position,
    src: PriceSrc<'_, 'info>,
) -> Result<()> {
    require!(position.size > 0, PerpError::BadAmount);
    let t = now()?;
    let p = src.read(market, t, Venue::L1)?;
    oracle::mark_used(market, &p);
    let exit = p.exec(!position.is_long);
    let fee = bps(notional(position.size, exit), market.params.fee_bps as u128) as u64;
    let (borrow, left) = position.take_borrow(t);
    market.pool += borrow;
    let payout = settle(market, position, exit, left);
    let fee = fee.min(payout);
    market.pool += fee;
    trader.collateral += payout - fee;
    Ok(())
}

fn do_add_margin(trader: &mut Trader, position: &mut Position, amount: u64) -> Result<()> {
    require!(position.size > 0 && amount > 0, PerpError::BadAmount);
    trader.collateral = trader.collateral.checked_sub(amount).ok_or(PerpError::NotEnoughCollateral)?;
    position.margin += amount;
    Ok(())
}

fn do_remove_margin<'info>(
    market: &Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &mut Account<'info, Position>,
    src: PriceSrc<'_, 'info>,
    lazer: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    require!(position.size > 0, PerpError::BadAmount);
    // The receiver of a pending transfer must get what they were shown.
    require!(!position.is_pending(), PerpError::TransferPending);
    // This instruction runs on Solana and inside ERs alike, so the program, not the trader, picks the source.
    let t = now()?;
    let price = oracle::read_margin_price(market, src.feed, lazer, (src.instructions, src.oracle), t)?.price;
    position.margin = position.margin.checked_sub(amount).ok_or(PerpError::BadAmount)?;
    require!(position.margin >= MIN_MARGIN, PerpError::BadAmount);
    require!(position.equity(price, t) * market.params.max_leverage as i128 >= notional(position.size, price) as i128, PerpError::TooMuchLeverage);
    trader.collateral += amount;
    Ok(())
}

fn do_er_open_position<'info>(
    owner: Pubkey,
    market: &Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    er_ledger: &mut Account<'info, ErLedger>,
    position: &mut Account<'info, Position>,
    src: PriceSrc<'_, 'info>,
    id: u64,
    is_long: bool,
    size: u64,
    margin: u64,
    limit_price: u64,
) -> Result<()> {
    require!(er_ledger.pending_rescue_collateral == 0, PerpError::Unauthorized);
    let t = now()?;
    let entry = src.read(market, t, Venue::Er)?.exec(is_long);
    require!(limit_price == 0 || (is_long && entry <= limit_price) || (!is_long && entry >= limit_price), PerpError::Slippage);
    let not = notional(size, entry);
    require!(size > 0 && margin >= MIN_MARGIN, PerpError::BadAmount);
    require!(not <= margin as u128 * market.params.max_leverage as u128, PerpError::TooMuchLeverage);

    let fee = bps(not, market.params.fee_bps as u128) as u64;
    let cost = margin.checked_add(fee).ok_or(PerpError::BadAmount)?;
    trader.collateral = trader.collateral.checked_sub(cost).ok_or(PerpError::NotEnoughCollateral)?;

    // Only this session's reservation counts: the shared Market is a stale read-only copy in the ER.
    let d = er_ledger.delta_of(market.key());
    let (session_oi, reserved) = if is_long { (d.oi_long_delta, d.reserved_long) } else { (d.oi_short_delta, d.reserved_short) };
    let next_oi = session_oi as i128 + not as i128;
    require!(next_oi <= reserved as i128 && next_oi <= d.session_pool() + fee as i128, PerpError::ErCapacity);

    er_ledger.record_open(market.key(), fee, is_long, not as u64)?;

    position.set_inner(Position {
        owner,
        pending_owner: Pubkey::default(),
        market: market.key(),
        id,
        size,
        entry_price: entry,
        margin,
        opened_at: t,
        transfer_ready_at: 0,
        is_long,
    });
    Ok(())
}

fn do_er_close_position<'info>(
    market: &Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    er_ledger: &mut Account<'info, ErLedger>,
    position: &mut Account<'info, Position>,
    src: PriceSrc<'_, 'info>,
) -> Result<()> {
    er_settle(market, trader, er_ledger, position, src)?;
    position.clear_slot();
    Ok(())
}

/// Closes `position` (a whole one, or the part a partial close takes) against this session's pool.
fn er_settle<'info>(
    market: &Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    er_ledger: &mut Account<'info, ErLedger>,
    position: &Position,
    src: PriceSrc<'_, 'info>,
) -> Result<()> {
    require!(position.size > 0, PerpError::BadAmount);
    let t = now()?;
    let exit = src.read(market, t, Venue::Er)?.exec(!position.is_long);
    let fee = bps(notional(position.size, exit), market.params.fee_bps as u128) as u64;
    let pnl = position.pnl(exit);
    // The borrow fee stays in the session pool: record_close credits it margin - net_payout.
    let (_, left) = position.take_borrow(t);
    let payout = if pnl >= 0 {
        // Winners are paid from this session's pool only. If it cannot cover the gain, the trade must be
        // closed on Solana, where the whole market pool backs it, instead of being silently cut.
        require!(pnl <= er_ledger.delta_of(market.key()).session_pool(), PerpError::ErPoolShort);
        left + pnl as u64
    } else {
        let loss = pnl.unsigned_abs().min(left as u128) as u64;
        left - loss
    };
    let fee = fee.min(payout);
    let net_payout = payout - fee;
    let entry_notional = notional(position.size, position.entry_price) as u64;
    er_ledger.record_close(market.key(), position.margin, net_payout, position.is_long, entry_notional)?;
    trader.collateral += net_payout;
    Ok(())
}

/// Owner, or the owner's unexpired session key.
fn check_signer(signer: Pubkey, owner: Pubkey, session: Option<&Account<AgentSession>>) -> Result<()> {
    if signer == owner {
        return Ok(());
    }
    let s = session.ok_or(error!(PerpError::Unauthorized))?;
    let (expected, _) = Pubkey::find_program_address(&[b"agent", owner.as_ref()], &crate::ID);
    require_keys_eq!(s.key(), expected, PerpError::Unauthorized);
    s.check(owner, signer, now()?)
}

/// Adds whatever `pda` lacks for its own rent plus its ER permission rent.
fn top_up<'info>(payer: &Signer<'info>, pda: &AccountInfo<'info>, system_program: &Program<'info, System>) -> Result<()> {
    let need = Rent::get()?.minimum_balance(pda.data_len()) + permission_rent();
    let missing = need.saturating_sub(pda.lamports());
    if missing > 0 {
        anchor_lang::system_program::transfer(
            CpiContext::new(system_program.to_account_info(), anchor_lang::system_program::Transfer { from: payer.to_account_info(), to: pda.clone() }),
            missing,
        )?;
    }
    Ok(())
}

fn now() -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp)
}
fn check_delays(a: i64, b: i64) -> Result<()> {
    require!((MIN_DELAY..=MAX_DELAY).contains(&a) && (MIN_DELAY..=MAX_DELAY).contains(&b), PerpError::BadAmount);
    Ok(())
}
fn bps(v: u128, b: u128) -> u128 {
    v * b / BPS
}
/// USD value, 6 decimals
fn notional(size: u64, price: u64) -> u128 {
    size as u128 * price as u128 / NOTIONAL_UNIT
}

/// `v + delta`, failing instead of wrapping or clamping.
fn add_signed(v: u64, delta: i128) -> Result<u64> {
    u64::try_from(v as i128 + delta).map_err(|_| error!(PerpError::BadAmount))
}

/// Settle `margin` against the pool at `price`; returns what the trader gets back.
fn settle(m: &mut Market, p: &Position, price: u64, margin: u64) -> u64 {
    let pnl = p.pnl(price);
    let oi = notional(p.size, p.entry_price) as u64;
    if p.is_long { m.oi_long = m.oi_long.saturating_sub(oi) } else { m.oi_short = m.oi_short.saturating_sub(oi) }
    if pnl >= 0 {
        let gain = (pnl as u128).min(m.pool as u128) as u64;
        m.pool -= gain;
        margin + gain
    } else {
        let loss = pnl.unsigned_abs().min(margin as u128) as u64;
        m.pool += loss;
        margin - loss
    }
}

fn mint_to<'info>(protocol: &Protocol, mint: &Account<'info, Mint>, to: &AccountInfo<'info>, authority: &AccountInfo<'info>, token_program: &Program<'info, Token>, amount: u64) -> Result<()> {
    let bump = [protocol.authority_bump];
    token::mint_to(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            MintTo { mint: mint.to_account_info(), to: to.clone(), authority: authority.clone() },
            &[&[AUTHORITY, &bump]],
        ),
        amount,
    )
}

// -------------------------------------------------------------------- state

#[account]
#[derive(InitSpace)]
pub struct Protocol {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub transfer_delay: i64,
    pub backup_delay: i64,
    pub market_count: u16,
    pub authority_bump: u8,
    pub bump: u8,
}

/// A timelocked admin change (see `propose_change`).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum AdminChange {
    /// Shorter user timelocks (longer ones apply at once with `set_delays`).
    Delays { transfer_delay: i64, backup_delay: i64 },
    /// A new ER validator list that adds a validator (default key = empty slot).
    Validators { validators: [Pubkey; MAX_VALIDATORS] },
    /// A replacement privacy keeper.
    Keeper { keeper: Pubkey },
    /// Hands the admin role to another key, e.g. a Squads multisig vault. It must sign `apply_change`.
    Admin { admin: Pubkey },
    /// A longer Pyth price age limit for one market.
    MaxPriceAge { market: u16, max_age: u16 },
}

impl AdminChange {
    /// PDA key: kind, then the market index (0 for protocol-wide changes).
    pub fn key(&self) -> [u8; 3] {
        let (kind, market) = match self {
            AdminChange::Delays { .. } => (0u8, 0u16),
            AdminChange::Validators { .. } => (1, 0),
            AdminChange::Keeper { .. } => (2, 0),
            AdminChange::Admin { .. } => (3, 0),
            AdminChange::MaxPriceAge { market, .. } => (4, *market),
        };
        let m = market.to_le_bytes();
        [kind, m[0], m[1]]
    }
    fn validate(&self) -> Result<()> {
        match self {
            AdminChange::Delays { transfer_delay, backup_delay } => check_delays(*transfer_delay, *backup_delay),
            AdminChange::Validators { validators } => {
                let n = validators.iter().take_while(|v| **v != Pubkey::default()).count();
                require!(n > 0 && validators[n..].iter().all(|v| *v == Pubkey::default()), PerpError::BadWallet);
                Ok(())
            }
            AdminChange::Keeper { keeper: k } | AdminChange::Admin { admin: k } => {
                require!(*k != Pubkey::default(), PerpError::BadWallet);
                Ok(())
            }
            AdminChange::MaxPriceAge { max_age, .. } => {
                require!((oracle::MIN_PRICE_AGE..=oracle::MAX_PRICE_AGE).contains(max_age), PerpError::BadMarket);
                Ok(())
            }
        }
    }
}

#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub change: AdminChange,
    /// Unix time from which anyone may apply it.
    pub ready_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Oracle {
    /// ed25519 key that signs the mainnet Pyth prices relayed to this program
    pub signer: Pubkey,
    /// seconds
    pub max_price_age: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct MarketParams {
    /// ASCII, zero padded
    pub symbol: [u8; 12],
    /// Pyth feed id
    pub feed_id: [u8; 32],
    pub max_leverage: u16,
    pub maintenance_bps: u16,
    /// charged on open and on close
    pub fee_bps: u16,
    /// most open interest per side, 6 decimals
    pub oi_cap: u64,
}

/// Exactly 32 bytes.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct MarketOracle {
    /// 0 = PythPull (trustless), 1 = SignedDemo (server-signed; devnet PRIVTEST demo only). Set at creation, never changed.
    pub kind: u8,
    /// Pyth Lazer feed id of the MagicBlock real-time oracle inside ERs; 0 = none. Set once by `set_lazer_feed`.
    pub lazer_id: u32,
    pub lazer_expo: i8,
    pub lazer_bump: u8,
    /// Oldest Pyth receiver price this market accepts, seconds; 0 = oracle::PYTH_MAX_AGE. Set by `set_max_price_age`.
    pub max_age: u16,
    /// Publish time of the newest Pyth receiver price this market has used. Older ones are refused.
    pub last_publish_time: i64,
    pub reserved: [u8; 15],
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub index: u16,
    /// Price source. Occupies the 32 bytes of the old unused devnet-Pyth field (all zero on existing markets,
    /// i.e. PythPull without a Lazer feed), so existing markets decode unchanged.
    pub oracle_cfg: MarketOracle,
    pub pool: u64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub bump: u8,
    pub params: MarketParams,
    /// Part of `oi_long` / `oi_short` reserved by ER sessions (`reserve_er_capacity`), backed by their own pools.
    pub er_long: u64,
    pub er_short: u64,
}

impl Market {
    /// Solana positions (OI outside ER reservations) are covered by the pool until the price doubles.
    fn solana_oi_covered(&self) -> bool {
        self.oi_long.saturating_sub(self.er_long) <= self.pool && self.oi_short.saturating_sub(self.er_short) <= self.pool
    }
}

#[account]
#[derive(InitSpace)]
pub struct Trader {
    pub wallet: Pubkey,
    /// default key = no backup
    pub backup: Pubkey,
    pub pending_backup: Pubkey,
    /// 0 = no change pending
    pub backup_ready_at: i64,
    pub collateral: u64,
    pub withdraw_amount: u64,
    /// 0 = no withdrawal pending
    pub withdraw_ready_at: i64,
    pub last_faucet: i64,
    pub bump: u8,
}

impl Trader {
    fn has_backup(&self) -> bool {
        self.backup != Pubkey::default()
    }
    fn controlled_by(&self, who: Pubkey) -> bool {
        who == self.wallet || (self.has_backup() && who == self.backup)
    }
    fn clear_withdraw(&mut self) {
        self.withdraw_amount = 0;
        self.withdraw_ready_at = 0;
    }
    fn clear_backup_change(&mut self) {
        self.pending_backup = Pubkey::default();
        self.backup_ready_at = 0;
    }
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    /// default key = no transfer pending
    pub pending_owner: Pubkey,
    pub market: Pubkey,
    pub id: u64,
    pub size: u64,
    pub entry_price: u64,
    pub margin: u64,
    pub opened_at: i64,
    pub transfer_ready_at: i64,
    pub is_long: bool,
}

impl Position {
    fn pnl(&self, price: u64) -> i128 {
        let diff = price as i128 - self.entry_price as i128;
        let diff = if self.is_long { diff } else { -diff };
        self.size as i128 * diff / NOTIONAL_UNIT as i128
    }
    /// Borrow fee owed at `t`, from `opened_at` (or `BORROW_START`, if later). May exceed the margin.
    fn borrow_fee(&self, t: i64) -> u64 {
        let secs = t.saturating_sub(self.opened_at.max(BORROW_START)).max(0) as u128;
        u64::try_from(notional(self.size, self.entry_price) * secs * BORROW_PER_HOUR / BORROW_UNIT).unwrap_or(u64::MAX)
    }
    /// Margin plus profit, minus the borrow fee owed so far.
    fn equity(&self, price: u64, t: i64) -> i128 {
        self.margin as i128 + self.pnl(price) - self.borrow_fee(t) as i128
    }
    fn is_healthy(&self, price: u64, m: &Market, t: i64) -> bool {
        self.equity(price, t) >= bps(notional(self.size, price), m.params.maintenance_bps as u128) as i128
    }
    /// The borrow fee actually collected at `t` (never more than the margin) and the margin left after it.
    fn take_borrow(&self, t: i64) -> (u64, u64) {
        let fee = self.borrow_fee(t).min(self.margin);
        (fee, self.margin - fee)
    }
    fn is_pending(&self) -> bool {
        self.pending_owner != Pubkey::default()
    }
    /// Clear the slot while keeping owner so the delegated PDA is immediately reusable in the ER.
    fn clear_slot(&mut self) {
        self.pending_owner = Pubkey::default();
        self.market = Pubkey::default();
        self.size = 0;
        self.entry_price = 0;
        self.margin = 0;
        self.opened_at = 0;
        self.transfer_ready_at = 0;
        self.is_long = false;
    }
    /// Change owner and drop any pending transfer.
    fn give_to(&mut self, owner: Pubkey) {
        self.owner = owner;
        self.pending_owner = Pubkey::default();
        self.transfer_ready_at = 0;
    }
}

#[account]
#[derive(InitSpace)]
pub struct AgentSession {
    pub owner: Pubkey,
    pub delegate: Pubkey,
    pub expires_at: i64,
    /// Max margin (6 decimals, mUSDC) per trade (open or add_margin). 0 = unlimited.
    pub max_margin: u64,
    pub bump: u8,
}

impl AgentSession {
    fn check(&self, owner: Pubkey, delegate: Pubkey, t: i64) -> Result<()> {
        require_keys_eq!(self.owner, owner, PerpError::Unauthorized);
        require_keys_eq!(self.delegate, delegate, PerpError::Unauthorized);
        require!(t < self.expires_at, PerpError::SessionExpired);
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct MarketDelta {
    pub market: Pubkey,
    /// Net change to `market.pool` from ER trades (+fees +losses -gains).
    pub pool_delta: i64,
    pub oi_long_delta: i64,
    pub oi_short_delta: i64,
    /// Capacity moved out of the shared Market by `reserve_er_capacity`; ER opens stay within it.
    pub reserved_long: u64,
    pub reserved_short: u64,
    /// Pool moved out of the Market with the reservation. ER winners are paid from it plus `pool_delta`.
    pub reserved_pool: u64,
}

impl MarketDelta {
    /// What this session can still pay out (never negative: payouts are bounded by it).
    fn session_pool(&self) -> i128 {
        self.reserved_pool as i128 + self.pool_delta as i128
    }
    fn is_empty(&self) -> bool {
        self.pool_delta == 0 && self.oi_long_delta == 0 && self.oi_short_delta == 0 && self.reserved_long == 0 && self.reserved_short == 0 && self.reserved_pool == 0
    }
}

#[account]
#[derive(InitSpace)]
pub struct ErLedger {
    pub owner: Pubkey,
    /// Collateral locked by `rescue_in_er` while `backup_trader` was not delegated.
    pub pending_rescue_collateral: u64,
    pub pending_rescue_to: Pubkey,
    pub bump: u8,
    pub deltas: [MarketDelta; MAX_ER_MARKETS],
}

impl ErLedger {
    fn delta_of(&self, market: Pubkey) -> MarketDelta {
        self.deltas.iter().copied().find(|d| d.market == market).unwrap_or_default()
    }
    fn delta_mut(&mut self, market: Pubkey) -> Result<&mut MarketDelta> {
        if let Some(i) = self.deltas.iter().position(|d| d.market == market) {
            return Ok(&mut self.deltas[i]);
        }
        if let Some(i) = self.deltas.iter().position(|d| d.market == Pubkey::default() || d.is_empty()) {
            self.deltas[i] = MarketDelta { market, ..MarketDelta::default() };
            return Ok(&mut self.deltas[i]);
        }
        Err(error!(PerpError::ErLedgerFull))
    }
    fn record_open(&mut self, market: Pubkey, fee: u64, is_long: bool, notional: u64) -> Result<()> {
        let d = self.delta_mut(market)?;
        d.pool_delta = d.pool_delta.checked_add(fee as i64).ok_or(PerpError::BadAmount)?;
        if is_long {
            d.oi_long_delta = d.oi_long_delta.checked_add(notional as i64).ok_or(PerpError::BadAmount)?;
        } else {
            d.oi_short_delta = d.oi_short_delta.checked_add(notional as i64).ok_or(PerpError::BadAmount)?;
        }
        Ok(())
    }
    fn record_close(&mut self, market: Pubkey, margin: u64, net_payout: u64, is_long: bool, entry_notional: u64) -> Result<()> {
        let d = self.delta_mut(market)?;
        let pool_change = (margin as i128 - net_payout as i128) as i64;
        d.pool_delta = d.pool_delta.checked_add(pool_change).ok_or(PerpError::BadAmount)?;
        if is_long {
            d.oi_long_delta = d.oi_long_delta.checked_sub(entry_notional as i64).ok_or(PerpError::BadAmount)?;
        } else {
            d.oi_short_delta = d.oi_short_delta.checked_sub(entry_notional as i64).ok_or(PerpError::BadAmount)?;
        }
        Ok(())
    }
}

// -------------------------------------------------------------------- accounts
//
// `OpenPosition` proves the market is real (PDA check) and stores it in the position. Every later
// instruction only has to match it: position.market -> market -> the signed price for that market.

#[derive(Accounts)]
pub struct InitProtocol<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Protocol::INIT_SPACE, seeds = [b"protocol"], bump)]
    pub protocol: Box<Account<'info, Protocol>>,
    /// CHECK: only ever a PDA signer
    #[account(seeds = [AUTHORITY], bump)]
    pub authority: AccountInfo<'info>,
    // "if_needed": the mint and vault from the single-market version are kept, with everyone's balances.
    #[account(init_if_needed, payer = admin, seeds = [b"mint"], bump, mint::decimals = 6, mint::authority = authority)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(init_if_needed, payer = admin, seeds = [b"vault"], bump, token::mint = mint, token::authority = authority)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(index: u16)]
pub struct AddMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"protocol"], bump = protocol.bump, has_one = admin, has_one = mint)]
    pub protocol: Box<Account<'info, Protocol>>,
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE, seeds = [AUTHORITY, &index.to_le_bytes()], bump)]
    pub market: Box<Account<'info, Market>>,
    /// CHECK: only ever a PDA signer
    #[account(seeds = [AUTHORITY], bump = protocol.authority_bump)]
    pub authority: AccountInfo<'info>,
    #[account(mut)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [b"vault"], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetDelays<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Account<'info, Protocol>,
}

#[derive(Accounts)]
pub struct SetOracle<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Account<'info, Protocol>,
    #[account(init_if_needed, payer = admin, space = 8 + Oracle::INIT_SPACE, seeds = [b"oracle"], bump)]
    pub oracle: Account<'info, Oracle>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(change: AdminChange)]
pub struct ProposeChange<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Box<Account<'info, Protocol>>,
    #[account(init, payer = admin, space = 8 + Proposal::INIT_SPACE, seeds = [PROPOSAL_SEED, &change.key()], bump)]
    pub proposal: Box<Account<'info, Proposal>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(key: [u8; 3])]
pub struct CancelChange<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Box<Account<'info, Protocol>>,
    #[account(mut, close = admin, seeds = [PROPOSAL_SEED, &key], bump = proposal.bump)]
    pub proposal: Box<Account<'info, Proposal>>,
}

#[derive(Accounts)]
#[instruction(key: [u8; 3])]
pub struct ApplyChange<'info> {
    #[account(mut, seeds = [b"protocol"], bump = protocol.bump)]
    pub protocol: Box<Account<'info, Protocol>>,
    #[account(mut, close = admin, seeds = [PROPOSAL_SEED, &key], bump = proposal.bump)]
    pub proposal: Box<Account<'info, Proposal>>,
    /// CHECK: the current admin, refunded the proposal's rent.
    #[account(mut, address = protocol.admin)]
    pub admin: UncheckedAccount<'info>,
    /// Singletons: only ever created at their PDA, so the account type is enough.
    #[account(mut)]
    pub validator_allowlist: Option<Box<Account<'info, ValidatorAllowlist>>>,
    #[account(mut)]
    pub privacy_config: Option<Box<Account<'info, PrivacyConfig>>>,
    #[account(mut)]
    pub market: Option<Box<Account<'info, Market>>>,
    pub new_admin: Option<Signer<'info>>,
}

#[derive(Accounts)]
pub struct InitTrader<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: any wallet; only used as a seed
    pub wallet: AccountInfo<'info>,
    #[account(init, payer = payer, space = 8 + Trader::INIT_SPACE, seeds = [b"trader", wallet.key().as_ref()], bump)]
    pub trader: Account<'info, Trader>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump)]
    pub protocol: Box<Account<'info, Protocol>>,
    /// CHECK: only ever a PDA signer
    #[account(seeds = [AUTHORITY], bump = protocol.authority_bump)]
    pub authority: AccountInfo<'info>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, address = protocol.mint)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = owner)]
    pub user_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MoveFunds<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump)]
    pub protocol: Box<Account<'info, Protocol>>,
    /// CHECK: only ever a PDA signer
    #[account(seeds = [AUTHORITY], bump = protocol.authority_bump)]
    pub authority: AccountInfo<'info>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"vault"], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = protocol.mint, token::authority = owner)]
    pub user_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct OwnerTrader<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump)]
    pub protocol: Account<'info, Protocol>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Account<'info, Trader>,
}

#[derive(Accounts)]
pub struct OwnerOrBackup<'info> {
    pub caller: Signer<'info>,
    #[account(mut, constraint = trader.controlled_by(caller.key()) @ PerpError::Unauthorized)]
    pub trader: Account<'info, Trader>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(init, payer = owner, space = 8 + Position::INIT_SPACE, seeds = [b"position", owner.key().as_ref(), &id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

/// Same accounts as `Trade` except `market` is read-only, so `add_margin` and `remove_margin`
/// work identically on both L1 and MagicBlock ER without delegating `Market`. `lazer_feed` must be the
/// market's MagicBlock Lazer account when it has one: remove_margin uses it whenever it holds a fresh price.
#[derive(Accounts)]
pub struct MarginTrade<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
    /// CHECK: identity (PDA address) and owner checked in oracle::read_margin_price; ignored without a Lazer feed
    pub lazer_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    pub liquidator: Signer<'info>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, has_one = owner, has_one = market, close = owner)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: position owner; receives the rent refund
    #[account(mut)]
    pub owner: AccountInfo<'info>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    /// Must differ from `trader`: two copies of one account would overwrite each other on exit.
    #[account(
        mut, seeds = [b"trader", liquidator.key().as_ref()], bump = liquidator_trader.bump,
        constraint = liquidator.key() != owner.key() @ PerpError::Unauthorized
    )]
    pub liquidator_trader: Box<Account<'info, Trader>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ProposeTransfer<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump)]
    pub protocol: Box<Account<'info, Protocol>>,
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct AcceptTransfer<'info> {
    pub receiver: Signer<'info>,
    pub market: Box<Account<'info, Market>>,
    /// The receiver must already have a trader account.
    #[account(seeds = [b"trader", receiver.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = market, constraint = position.pending_owner == receiver.key() @ PerpError::Unauthorized)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CancelTransfer<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [b"trader", position.owner.as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut)]
    pub position: Box<Account<'info, Position>>,
}

#[derive(Accounts)]
pub struct Rescue<'info> {
    pub caller: Signer<'info>,
    #[account(
        mut,
        constraint = trader.has_backup() @ PerpError::NoBackup,
        constraint = trader.controlled_by(caller.key()) @ PerpError::Unauthorized
    )]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"trader", trader.backup.as_ref()], bump = backup_trader.bump)]
    pub backup_trader: Box<Account<'info, Trader>>,
}

#[derive(Accounts)]
pub struct ApproveAgent<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + AgentSession::INIT_SPACE, seeds = [b"agent", owner.key().as_ref()], bump)]
    pub agent_session: Account<'info, AgentSession>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevokeAgent<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"agent", owner.key().as_ref()], bump = agent_session.bump, has_one = owner, close = owner)]
    pub agent_session: Account<'info, AgentSession>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct AgentOpenPosition<'info> {
    #[account(mut)]
    pub delegate: Signer<'info>,
    /// CHECK: position owner; authorized via agent_session
    pub owner: AccountInfo<'info>,
    #[account(seeds = [b"agent", owner.key().as_ref()], bump = agent_session.bump)]
    pub agent_session: Box<Account<'info, AgentSession>>,
    #[account(mut, seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(init, payer = delegate, space = 8 + Position::INIT_SPACE, seeds = [b"position", owner.key().as_ref(), &id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AgentTrade<'info> {
    #[account(mut)]
    pub delegate: Signer<'info>,
    /// CHECK: position owner; authorized via agent_session
    pub owner: AccountInfo<'info>,
    #[account(seeds = [b"agent", owner.key().as_ref()], bump = agent_session.bump)]
    pub agent_session: Box<Account<'info, AgentSession>>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

/// Same accounts as `AgentTrade` except `market` is read-only (works on both L1 and ER).
#[derive(Accounts)]
pub struct AgentMarginTrade<'info> {
    #[account(mut)]
    pub delegate: Signer<'info>,
    /// CHECK: position owner; authorized via agent_session
    pub owner: AccountInfo<'info>,
    #[account(seeds = [b"agent", owner.key().as_ref()], bump = agent_session.bump)]
    pub agent_session: Box<Account<'info, AgentSession>>,
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
    /// CHECK: identity (PDA address) and owner checked in oracle::read_margin_price; ignored without a Lazer feed
    pub lazer_feed: UncheckedAccount<'info>,
}

// -------------------------------------------------------------------- MagicBlock ER accounts

#[derive(Accounts)]
pub struct InitErLedger<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + ErLedger::INIT_SPACE, seeds = [b"er_ledger", owner.key().as_ref()], bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct InitPositionSlot<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init_if_needed, payer = owner, space = 8 + Position::INIT_SPACE, seeds = [b"position", owner.key().as_ref(), &id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateAccount<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [VALIDATORS_SEED], bump = validator_allowlist.bump)]
    pub validator_allowlist: Box<Account<'info, ValidatorAllowlist>>,
    /// CHECK: PDA seeds verified via invoke_signed in `delegate_account`
    #[account(mut, del)]
    pub pda: AccountInfo<'info>,
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct ErOpenPosition<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: position owner; must equal `signer` or be authorized via `agent_session`
    pub owner: AccountInfo<'info>,
    pub agent_session: Option<Box<Account<'info, AgentSession>>>,
    /// Read-only on L1 so base-layer trades are never blocked.
    #[account(seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"er_ledger", owner.key().as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    /// The wallet-seeded slot `[b"position", owner, id]`, or a private slot the owner has claimed.
    #[account(
        mut,
        constraint = position.size == 0 @ PerpError::SlotInUse,
        constraint = (position.key() == Pubkey::find_program_address(&[b"position", owner.key().as_ref(), &id.to_le_bytes()], &crate::ID).0
            && (position.owner == owner.key() || position.owner == Pubkey::default()))
            || (is_private_slot(&position.to_account_info()) && position.owner == owner.key()) @ PerpError::Unauthorized
    )]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ErTrade<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: position owner; must equal `signer` or be authorized via `agent_session`
    pub owner: AccountInfo<'info>,
    pub agent_session: Option<Box<Account<'info, AgentSession>>>,
    /// Read-only on L1 so base-layer trades are never blocked.
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"er_ledger", owner.key().as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    #[account(mut, has_one = owner, has_one = market)]
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct CommitEr<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    pub agent_session: Option<Box<Account<'info, AgentSession>>>,
    #[account(mut)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"er_ledger", trader.wallet.as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    /// CHECK: the ledger's ER permission. It only exists on a private (TEE) session.
    #[account(seeds = [PERMISSION_SEED, er_ledger.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub ledger_permission: AccountInfo<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct UndelegatePosition<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(mut, constraint = position.owner == caller.key() @ PerpError::Unauthorized)]
    pub position: Box<Account<'info, Position>>,
}

#[commit]
#[derive(Accounts)]
pub struct RescueInEr<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(
        mut,
        constraint = trader.has_backup() @ PerpError::NoBackup,
        constraint = trader.controlled_by(caller.key()) @ PerpError::Unauthorized
    )]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"er_ledger", trader.wallet.as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
}

#[derive(Accounts)]
pub struct ClaimErRescue<'info> {
    #[account(mut, seeds = [b"er_ledger", er_ledger.owner.as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    #[account(mut, seeds = [b"trader", backup_trader.wallet.as_ref()], bump = backup_trader.bump)]
    pub backup_trader: Box<Account<'info, Trader>>,
}

#[derive(Accounts)]
pub struct ReserveEr<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    /// Must be on Solana (owned by this program), i.e. not delegated.
    #[account(mut, seeds = [b"er_ledger", owner.key().as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    #[account(mut, seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

#[derive(Accounts)]
pub struct SettleErMarket<'info> {
    #[account(mut, seeds = [b"er_ledger", er_ledger.owner.as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    #[account(mut, seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

// -------------------------------------------------------------------- Private mode accounts

#[account]
#[derive(InitSpace)]
pub struct PrivacyConfig {
    /// Member of every private account; runs liquidations inside the TEE.
    pub keeper: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ValidatorAllowlist {
    /// Default key = empty slot.
    pub validators: [Pubkey; MAX_VALIDATORS],
    pub bump: u8,
}

impl ValidatorAllowlist {
    /// A delegation must name a validator, and it must be on the list.
    fn check(&self, validator: Option<Pubkey>) -> Result<()> {
        let v = validator.ok_or(error!(PerpError::ValidatorNotAllowed))?;
        require!(v != Pubkey::default() && self.validators.contains(&v), PerpError::ValidatorNotAllowed);
        Ok(())
    }
}

#[derive(Accounts)]
pub struct SetValidators<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Account<'info, Protocol>,
    #[account(init_if_needed, payer = admin, space = 8 + ValidatorAllowlist::INIT_SPACE, seeds = [VALIDATORS_SEED], bump)]
    pub validator_allowlist: Account<'info, ValidatorAllowlist>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetKeeper<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Account<'info, Protocol>,
    #[account(init_if_needed, payer = admin, space = 8 + PrivacyConfig::INIT_SPACE, seeds = [PRIVACY_CONFIG_SEED], bump)]
    pub privacy_config: Account<'info, PrivacyConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(seed: [u8; 32])]
pub struct InitPrivateSlot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = PRIVATE_SLOT_SPACE, seeds = [PRIVATE_SLOT_SEED, seed.as_ref()], bump)]
    pub position: Box<Account<'info, Position>>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegatePrivateSlot<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [VALIDATORS_SEED], bump = validator_allowlist.bump)]
    pub validator_allowlist: Box<Account<'info, ValidatorAllowlist>>,
    /// CHECK: PDA seeds verified via invoke_signed in `delegate_private_slot`
    #[account(mut, del)]
    pub pda: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ErClaimPrivateSlot<'info> {
    pub signer: Signer<'info>,
    /// CHECK: proven by the nonce; must equal `signer` or be authorized via `agent_session`
    pub owner: AccountInfo<'info>,
    pub agent_session: Option<Box<Account<'info, AgentSession>>>,
    #[account(mut)]
    pub position: Box<Account<'info, Position>>,
}

#[derive(Accounts)]
pub struct ErSetPrivacy<'info> {
    pub signer: Signer<'info>,
    /// CHECK: must equal `signer` or be authorized via `agent_session`
    pub owner: AccountInfo<'info>,
    pub agent_session: Option<Box<Account<'info, AgentSession>>>,
    /// Read for the backup wallet. May also be one of the targets in `remaining_accounts`.
    #[account(seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(seeds = [PRIVACY_CONFIG_SEED], bump = privacy_config.bump)]
    pub privacy_config: Box<Account<'info, PrivacyConfig>>,
    /// CHECK: MagicBlock Permission Program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: AccountInfo<'info>,
    /// CHECK: MagicBlock magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ErLiquidate<'info> {
    pub liquidator: Signer<'info>,
    pub market: Box<Account<'info, Market>>,
    /// CHECK: claimed position owner; checked against the slot in the handler (uniform error)
    pub owner: AccountInfo<'info>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"er_ledger", owner.key().as_ref()], bump = er_ledger.bump)]
    pub er_ledger: Box<Account<'info, ErLedger>>,
    /// Owner and market are checked in the handler, so every miss fails the same way.
    #[account(mut)]
    pub position: Box<Account<'info, Position>>,
    /// The liquidator's own Trader, delegated to the same ER; receives the fee.
    /// Must differ from `trader`: two copies of one account would overwrite each other on exit.
    #[account(
        mut, seeds = [b"trader", liquidator.key().as_ref()], bump = liquidator_trader.bump,
        constraint = liquidator.key() != owner.key() @ PerpError::Unauthorized
    )]
    pub liquidator_trader: Box<Account<'info, Trader>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: owner, identity, verification, age and confidence checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct IsLiquidatable<'info> {
    pub market: Box<Account<'info, Market>>,
    pub position: Box<Account<'info, Position>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct QuotePrice<'info> {
    pub market: Box<Account<'info, Market>>,
    /// SignedDemo market only (with `instructions`); ignored for PythPull markets.
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read_price
    pub instructions: AccountInfo<'info>,
    /// CHECK: checked in oracle::read_price
    pub price_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SetLazerFeed<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [b"protocol"], bump = protocol.bump, has_one = admin)]
    pub protocol: Box<Account<'info, Protocol>>,
    #[account(mut, seeds = [AUTHORITY, &market.index.to_le_bytes()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

#[error_code]
pub enum PerpError {
    #[msg("This transaction has no valid signed price for this market")]
    BadOracle,
    #[msg("The signed price is too old, try again in a moment")]
    StalePrice,
    #[msg("Pyth price is too uncertain right now")]
    PriceUncertain,
    #[msg("Invalid amount")]
    BadAmount,
    #[msg("Invalid wallet")]
    BadWallet,
    #[msg("Not enough free collateral")]
    NotEnoughCollateral,
    #[msg("Over this market's leverage limit")]
    TooMuchLeverage,
    #[msg("Price moved past your limit")]
    Slippage,
    #[msg("Open interest limit reached")]
    PoolFull,
    #[msg("Position is healthy and cannot be liquidated")]
    Healthy,
    #[msg("Position is too close to liquidation to transfer")]
    Unhealthy,
    #[msg("A transfer is pending on this position")]
    TransferPending,
    #[msg("Nothing is pending")]
    NothingPending,
    #[msg("Still timelocked")]
    Timelocked,
    #[msg("This wallet has a backup: request the withdrawal first")]
    WithdrawNotRequested,
    #[msg("No backup wallet is set")]
    NoBackup,
    #[msg("Faucet: one claim every 10 minutes")]
    FaucetCooldown,
    #[msg("Not allowed")]
    Unauthorized,
    #[msg("Invalid market settings")]
    BadMarket,
    #[msg("Invalid session expiry")]
    BadExpiry,
    #[msg("Session key has expired")]
    SessionExpired,
    #[msg("Over session key margin limit")]
    OverSessionLimit,
    #[msg("ER position slot is already in use")]
    SlotInUse,
    #[msg("ER ledger market delta slots full; settle to L1 first")]
    ErLedgerFull,
    #[msg("No pending ER rescue collateral to claim")]
    NothingToClaim,
    #[msg("Private session: close every position before leaving; snapshots to Solana are disabled")]
    PrivateSession,
    #[msg("A private position is still open")]
    PrivatePositionOpen,
    #[msg("At most 8 viewers")]
    TooManyViewers,
    #[msg("Wrong permission account")]
    BadPermission,
    #[msg("Not a private position slot")]
    BadPrivateSlot,
    #[msg("Price account is not this market's feed")]
    WrongFeed,
    #[msg("Price account is not owned by the Pyth receiver / MagicBlock oracle program")]
    WrongFeedOwner,
    #[msg("Pyth price update is not fully Wormhole-verified")]
    NotFullyVerified,
    #[msg("Not liquidatable with these accounts")]
    NotLiquidatable,
    #[msg("This price is older than one this market already used, fetch a fresh one")]
    PriceWentBack,
    #[msg("Accounts can only be delegated to an approved ER validator")]
    ValidatorNotAllowed,
    #[msg("Over this ER session's reserved capacity for the market: reserve more on Solana first")]
    ErCapacity,
    #[msg("This ER session's pool cannot cover the gain: close the position on Solana instead")]
    ErPoolShort,
    #[msg("This admin change weakens a protection: propose it with propose_change and apply it after the delay")]
    NeedsTimelock,
    #[msg("This admin change needs the account it changes")]
    MissingAccount,
    #[msg("A private position cannot be sent: close it, or exit the private session first")]
    PrivateNoTransfer,
}
