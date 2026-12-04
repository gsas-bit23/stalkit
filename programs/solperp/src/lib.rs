//! SOL-PERP on devnet: isolated-margin positions that are their own accounts, can be handed to
//! another wallet without being closed, and can be rescued to a pre-registered backup wallet.
//!
//! All user money sits in one vault. `Trader.collateral`, `Position.margin` and `Market.pool` are
//! ledger entries over it, so: vault balance == sum(collateral) + sum(margin) + pool.
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod oracle;

declare_id!("6cFXZQPsovqiTkEpMmjmYS4zBVWZd5H2zAG2eF1koZH2");

pub const BPS: u128 = 10_000;
pub const SOL_UNIT: u128 = 1_000_000_000;
pub const MAX_LEVERAGE: u128 = 10;
pub const MAINTENANCE_BPS: u128 = 500; // 5% of notional
pub const FEE_BPS: u128 = 10; // 0.1% on open and close
pub const LIQ_FEE_BPS: u128 = 50; // 0.5% of notional, paid out of the position's margin
pub const MIN_MARGIN: u64 = 1_000_000; // 1 mUSDC
pub const POOL_SEED: u64 = 1_000_000_000_000; // 1,000,000 mUSDC
pub const FAUCET_AMOUNT: u64 = 1_000_000_000; // 1,000 mUSDC
pub const FAUCET_COOLDOWN: i64 = 600;
pub const MIN_DELAY: i64 = 30;
pub const MAX_DELAY: i64 = 7 * 86_400;

#[program]
pub mod solperp {
    use super::*;

    pub fn init_market(ctx: Context<InitMarket>, transfer_delay: i64, backup_delay: i64) -> Result<()> {
        check_delays(transfer_delay, backup_delay)?;
        oracle::read(&ctx.accounts.price_feed, now()?)?;
        let m = &mut ctx.accounts.market;
        m.admin = ctx.accounts.admin.key();
        m.mint = ctx.accounts.mint.key();
        m.price_feed = ctx.accounts.price_feed.key();
        m.transfer_delay = transfer_delay;
        m.backup_delay = backup_delay;
        m.pool = POOL_SEED;
        m.bump = ctx.bumps.market;
        mint_to(&ctx.accounts.market, &ctx.accounts.mint, &ctx.accounts.vault.to_account_info(), &ctx.accounts.token_program, POOL_SEED)
    }

    /// Admin can tune the timelocks. Transfers already in flight keep the deadline they started with.
    pub fn set_delays(ctx: Context<SetDelays>, transfer_delay: i64, backup_delay: i64) -> Result<()> {
        check_delays(transfer_delay, backup_delay)?;
        ctx.accounts.market.transfer_delay = transfer_delay;
        ctx.accounts.market.backup_delay = backup_delay;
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
        mint_to(&ctx.accounts.market, &ctx.accounts.mint, &ctx.accounts.user_token.to_account_info(), &ctx.accounts.token_program, FAUCET_AMOUNT)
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
        t.withdraw_ready_at = now()? + ctx.accounts.market.transfer_delay;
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
        let bump = [a.market.bump];
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.to_account_info(),
                Transfer { from: a.vault.to_account_info(), to: a.user_token.to_account_info(), authority: a.market.to_account_info() },
                &[&[b"market", &bump]],
            ),
            amount,
        )
    }

    // ---------------------------------------------------------------- trading

    /// `size` is in lamports of SOL. `limit_price` (6 decimals) is the worst acceptable entry; 0 = none.
    pub fn open_position(ctx: Context<OpenPosition>, id: u64, is_long: bool, size: u64, margin: u64, limit_price: u64) -> Result<()> {
        let a = ctx.accounts;
        let t = now()?;
        let entry = oracle::read(&a.price_feed, t)?.exec(is_long);
        require!(limit_price == 0 || (is_long && entry <= limit_price) || (!is_long && entry >= limit_price), PerpError::Slippage);
        let notional = notional(size, entry);
        require!(size > 0 && margin >= MIN_MARGIN, PerpError::BadAmount);
        require!(notional <= margin as u128 * MAX_LEVERAGE, PerpError::TooMuchLeverage);

        let fee = bps(notional, FEE_BPS) as u64;
        let cost = margin.checked_add(fee).ok_or(PerpError::BadAmount)?;
        a.trader.collateral = a.trader.collateral.checked_sub(cost).ok_or(PerpError::NotEnoughCollateral)?;

        let m = &mut a.market;
        m.pool += fee;
        let oi = if is_long { &mut m.oi_long } else { &mut m.oi_short };
        *oi += notional as u64;
        // Each side's open interest is capped by the pool, so every payout is covered until SOL doubles.
        require!(*oi <= m.pool, PerpError::PoolFull);

        a.position.set_inner(Position {
            owner: a.owner.key(),
            pending_owner: Pubkey::default(),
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

    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        let a = ctx.accounts;
        let exit = oracle::read(&a.price_feed, now()?)?.exec(!a.position.is_long);
        let fee = bps(notional(a.position.size, exit), FEE_BPS) as u64;
        let payout = settle(&mut a.market, &a.position, exit, a.position.margin);
        let fee = fee.min(payout);
        a.market.pool += fee;
        a.trader.collateral += payout - fee;
        Ok(())
    }

    pub fn add_margin(ctx: Context<AdjustMargin>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.trader.collateral = a.trader.collateral.checked_sub(amount).ok_or(PerpError::NotEnoughCollateral)?;
        a.position.margin += amount;
        Ok(())
    }

    pub fn remove_margin(ctx: Context<AdjustMargin>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        // The receiver of a pending transfer must get what they were shown.
        require!(!a.position.is_pending(), PerpError::TransferPending);
        let price = oracle::read(&a.price_feed, now()?)?.price;
        let p = &mut a.position;
        p.margin = p.margin.checked_sub(amount).ok_or(PerpError::BadAmount)?;
        require!(p.margin >= MIN_MARGIN, PerpError::BadAmount);
        require!(p.equity(price) * MAX_LEVERAGE as i128 >= notional(p.size, price) as i128, PerpError::TooMuchLeverage);
        a.trader.collateral += amount;
        Ok(())
    }

    /// Permissionless. Whatever is left after loss and fee goes back to the position owner.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let a = ctx.accounts;
        let price = oracle::read(&a.price_feed, now()?)?.price;
        require!(!a.position.is_healthy(price), PerpError::Healthy);
        let fee = (bps(notional(a.position.size, price), LIQ_FEE_BPS) as u64).min(a.position.margin);
        let payout = settle(&mut a.market, &a.position, price, a.position.margin - fee);
        a.trader.collateral += payout;
        a.liquidator_trader.collateral += fee;
        Ok(())
    }

    // ---------------------------------------------------------------- send a position

    /// To the registered backup: instant. To anyone else: timelock, then the receiver must accept.
    pub fn propose_transfer(ctx: Context<ProposeTransfer>, new_owner: Pubkey) -> Result<()> {
        let a = ctx.accounts;
        require!(new_owner != a.owner.key() && new_owner != Pubkey::default(), PerpError::BadWallet);
        if new_owner == a.trader.backup {
            a.position.give_to(new_owner);
            return Ok(());
        }
        let t = now()?;
        let price = oracle::read(&a.price_feed, t)?.price;
        require!(a.position.is_healthy(price), PerpError::Unhealthy);
        a.position.pending_owner = new_owner;
        a.position.transfer_ready_at = t + a.market.transfer_delay;
        Ok(())
    }

    pub fn accept_transfer(ctx: Context<AcceptTransfer>) -> Result<()> {
        let a = ctx.accounts;
        let t = now()?;
        require!(t >= a.position.transfer_ready_at, PerpError::Timelocked);
        let price = oracle::read(&a.price_feed, t)?.price;
        require!(a.position.is_healthy(price), PerpError::Unhealthy);
        a.position.give_to(a.receiver.key());
        Ok(())
    }

    /// Owner, owner's backup wallet, or the receiver (declining).
    pub fn cancel_transfer(ctx: Context<CancelTransfer>) -> Result<()> {
        let a = ctx.accounts;
        let who = a.caller.key();
        require!(a.position.is_pending(), PerpError::NothingPending);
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
            t.backup_ready_at = now()? + ctx.accounts.market.backup_delay;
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
}

// -------------------------------------------------------------------- helpers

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
    size as u128 * price as u128 / SOL_UNIT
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

fn mint_to<'info>(market: &Account<'info, Market>, mint: &Account<'info, Mint>, to: &AccountInfo<'info>, token_program: &Program<'info, Token>, amount: u64) -> Result<()> {
    let bump = [market.bump];
    token::mint_to(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            MintTo { mint: mint.to_account_info(), to: to.clone(), authority: market.to_account_info() },
            &[&[b"market", &bump]],
        ),
        amount,
    )
}

// -------------------------------------------------------------------- state

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub price_feed: Pubkey,
    pub transfer_delay: i64,
    pub backup_delay: i64,
    pub pool: u64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub bump: u8,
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
        self.size as i128 * diff / SOL_UNIT as i128
    }
    fn equity(&self, price: u64) -> i128 {
        self.margin as i128 + self.pnl(price)
    }
    fn is_healthy(&self, price: u64) -> bool {
        self.equity(price) >= bps(notional(self.size, price), MAINTENANCE_BPS) as i128
    }
    fn is_pending(&self) -> bool {
        self.pending_owner != Pubkey::default()
    }
    /// Change owner and drop any pending transfer.
    fn give_to(&mut self, owner: Pubkey) {
        self.owner = owner;
        self.pending_owner = Pubkey::default();
        self.transfer_ready_at = 0;
    }
}

// -------------------------------------------------------------------- accounts

#[derive(Accounts)]
pub struct InitMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE, seeds = [b"market"], bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(init, payer = admin, seeds = [b"mint"], bump, mint::decimals = 6, mint::authority = market)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(init, payer = admin, seeds = [b"vault"], bump, token::mint = mint, token::authority = market)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: validated by oracle::read, then pinned in the market
    pub price_feed: AccountInfo<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetDelays<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"market"], bump = market.bump, has_one = admin)]
    pub market: Account<'info, Market>,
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
    #[account(seeds = [b"market"], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, address = market.mint)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = owner)]
    pub user_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct MoveFunds<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"market"], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, seeds = [b"vault"], bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = market.mint, token::authority = owner)]
    pub user_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct OwnerTrader<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"market"], bump = market.bump)]
    pub market: Account<'info, Market>,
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
    #[account(mut, seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(init, payer = owner, space = 8 + Position::INIT_SPACE, seeds = [b"position", owner.key().as_ref(), &id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner, close = owner)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct AdjustMargin<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    pub liquidator: Signer<'info>,
    #[account(mut, seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, has_one = owner, close = owner)]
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
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct ProposeTransfer<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [b"trader", owner.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, has_one = owner)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct AcceptTransfer<'info> {
    pub receiver: Signer<'info>,
    #[account(seeds = [b"market"], bump = market.bump, has_one = price_feed)]
    pub market: Box<Account<'info, Market>>,
    /// The receiver must already have a trader account.
    #[account(seeds = [b"trader", receiver.key().as_ref()], bump = trader.bump)]
    pub trader: Box<Account<'info, Trader>>,
    #[account(mut, constraint = position.pending_owner == receiver.key() @ PerpError::Unauthorized)]
    pub position: Box<Account<'info, Position>>,
    /// CHECK: pinned by has_one, validated by oracle::read
    pub price_feed: AccountInfo<'info>,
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

#[error_code]
pub enum PerpError {
    #[msg("Price account is not a valid Pyth SOL/USD update")]
    BadOracle,
    #[msg("Pyth price is too old, try again in a moment")]
    StalePrice,
    #[msg("Pyth price is too uncertain right now")]
    PriceUncertain,
    #[msg("Invalid amount")]
    BadAmount,
    #[msg("Invalid wallet")]
    BadWallet,
    #[msg("Not enough free collateral")]
    NotEnoughCollateral,
    #[msg("Over the 10x leverage limit")]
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
}
