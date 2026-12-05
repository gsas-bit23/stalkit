//! Perps on devnet: isolated-margin positions that are their own accounts, can be handed to
//! another wallet without being closed, and can be rescued to a pre-registered backup wallet.
//!
//! Every market has its own Pyth feed, limits and pool, so one market's losses cannot drain another.
//! All user money sits in one vault. `Trader.collateral`, `Position.margin` and `Market.pool` are
//! ledger entries over it, so: vault balance == sum(collateral) + sum(margin) + sum(pool).
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod oracle;

declare_id!("6cFXZQPsovqiTkEpMmjmYS4zBVWZd5H2zAG2eF1koZH2");

pub const BPS: u128 = 10_000;
/// Prices carry 10 decimals so that sub-cent tokens keep their precision.
pub const PRICE_DECIMALS: i32 = 10;
/// size (9 decimals) * price (10 decimals) / this = USD with 6 decimals
pub const NOTIONAL_UNIT: u128 = 10_000_000_000_000;
pub const LIQ_FEE_BPS: u128 = 50; // 0.5% of notional, paid out of the position's margin
pub const MIN_MARGIN: u64 = 1_000_000; // 1 mUSDC
pub const FAUCET_AMOUNT: u64 = 1_000_000_000; // 1,000 mUSDC
pub const FAUCET_COOLDOWN: i64 = 600;
/// Seed of the PDA that owns the vault and mint. It is the address of the old single market, whose
/// account data is no longer used.
pub const AUTHORITY: &[u8] = b"market";
pub const MIN_DELAY: i64 = 30;
pub const MAX_DELAY: i64 = 7 * 86_400;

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

    /// Lists any Pyth feed. The feed id is fixed for the life of the market.
    /// The pool starts at the OI cap (mock USDC), which is also the most each side can ever hold.
    pub fn add_market(ctx: Context<AddMarket>, index: u16, params: MarketParams) -> Result<()> {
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
        a.protocol.market_count += 1;
        a.market.set_inner(Market {
            index,
            unused: Pubkey::default(),
            pool: params.oi_cap,
            oi_long: 0,
            oi_short: 0,
            bump: ctx.bumps.market,
            params,
        });
        mint_to(&a.protocol, &a.mint, &a.vault.to_account_info(), &a.authority, &a.token_program, params.oi_cap)
    }

    /// Admin can tune the timelocks. Transfers already in flight keep the deadline they started with.
    pub fn set_delays(ctx: Context<SetDelays>, transfer_delay: i64, backup_delay: i64) -> Result<()> {
        check_delays(transfer_delay, backup_delay)?;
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
        do_open_position(a.owner.key(), &mut a.market, &mut a.trader, &mut a.position, &a.oracle, &a.instructions, id, is_long, size, margin, limit_price)
    }

    pub fn close_position(ctx: Context<Trade>) -> Result<()> {
        let a = ctx.accounts;
        do_close_position(&mut a.market, &mut a.trader, &a.position, &a.oracle, &a.instructions)?;
        a.position.close(a.owner.to_account_info())
    }

    pub fn add_margin(ctx: Context<Trade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        do_add_margin(&mut a.trader, &mut a.position, amount)
    }

    pub fn remove_margin(ctx: Context<Trade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        do_remove_margin(&a.market, &mut a.trader, &mut a.position, &a.oracle, &a.instructions, amount)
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
        do_open_position(a.owner.key(), &mut a.market, &mut a.trader, &mut a.position, &a.oracle, &a.instructions, id, is_long, size, margin, limit_price)
    }

    pub fn agent_close_position(ctx: Context<AgentTrade>) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        do_close_position(&mut a.market, &mut a.trader, &a.position, &a.oracle, &a.instructions)?;
        a.position.close(a.delegate.to_account_info())
    }

    pub fn agent_add_margin(ctx: Context<AgentTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        if a.agent_session.max_margin > 0 {
            require!(amount <= a.agent_session.max_margin, PerpError::OverSessionLimit);
        }
        do_add_margin(&mut a.trader, &mut a.position, amount)
    }

    pub fn agent_remove_margin(ctx: Context<AgentTrade>, amount: u64) -> Result<()> {
        let a = ctx.accounts;
        a.agent_session.check(a.owner.key(), a.delegate.key(), now()?)?;
        do_remove_margin(&a.market, &mut a.trader, &mut a.position, &a.oracle, &a.instructions, amount)
    }

    /// Permissionless. Whatever is left after loss and fee goes back to the position owner.
    pub fn liquidate(ctx: Context<Liquidate>) -> Result<()> {
        let a = ctx.accounts;
        let price = oracle::read(&a.instructions, &a.oracle, &a.market, now()?)?.price;
        require!(!a.position.is_healthy(price, &a.market), PerpError::Healthy);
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
        let price = oracle::read(&a.instructions, &a.oracle, &a.market, t)?.price;
        require!(a.position.is_healthy(price, &a.market), PerpError::Unhealthy);
        a.position.pending_owner = new_owner;
        a.position.transfer_ready_at = t + a.protocol.transfer_delay;
        Ok(())
    }

    pub fn accept_transfer(ctx: Context<AcceptTransfer>) -> Result<()> {
        let a = ctx.accounts;
        let t = now()?;
        require!(t >= a.position.transfer_ready_at, PerpError::Timelocked);
        let price = oracle::read(&a.instructions, &a.oracle, &a.market, t)?.price;
        require!(a.position.is_healthy(price, &a.market), PerpError::Unhealthy);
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

fn do_open_position<'info>(
    owner: Pubkey,
    market: &mut Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &mut Account<'info, Position>,
    oracle: &Account<'info, Oracle>,
    instructions: &AccountInfo<'info>,
    id: u64,
    is_long: bool,
    size: u64,
    margin: u64,
    limit_price: u64,
) -> Result<()> {
    let t = now()?;
    let entry = oracle::read(instructions, oracle, market, t)?.exec(is_long);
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
    require!(*oi <= market.pool.min(market.params.oi_cap), PerpError::PoolFull);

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

fn do_close_position<'info>(
    market: &mut Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &Account<'info, Position>,
    oracle: &Account<'info, Oracle>,
    instructions: &AccountInfo<'info>,
) -> Result<()> {
    let exit = oracle::read(instructions, oracle, market, now()?)?.exec(!position.is_long);
    let fee = bps(notional(position.size, exit), market.params.fee_bps as u128) as u64;
    let payout = settle(market, position, exit, position.margin);
    let fee = fee.min(payout);
    market.pool += fee;
    trader.collateral += payout - fee;
    Ok(())
}

fn do_add_margin(trader: &mut Trader, position: &mut Position, amount: u64) -> Result<()> {
    require!(amount > 0, PerpError::BadAmount);
    trader.collateral = trader.collateral.checked_sub(amount).ok_or(PerpError::NotEnoughCollateral)?;
    position.margin += amount;
    Ok(())
}

fn do_remove_margin<'info>(
    market: &Account<'info, Market>,
    trader: &mut Account<'info, Trader>,
    position: &mut Account<'info, Position>,
    oracle: &Account<'info, Oracle>,
    instructions: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    // The receiver of a pending transfer must get what they were shown.
    require!(!position.is_pending(), PerpError::TransferPending);
    let price = oracle::read(instructions, oracle, market, now()?)?.price;
    position.margin = position.margin.checked_sub(amount).ok_or(PerpError::BadAmount)?;
    require!(position.margin >= MIN_MARGIN, PerpError::BadAmount);
    require!(position.equity(price) * market.params.max_leverage as i128 >= notional(position.size, price) as i128, PerpError::TooMuchLeverage);
    trader.collateral += amount;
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

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub index: u16,
    /// Was a devnet Pyth account. Kept so that markets listed before the signed oracle still decode.
    pub unused: Pubkey,
    pub pool: u64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub bump: u8,
    pub params: MarketParams,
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
    fn equity(&self, price: u64) -> i128 {
        self.margin as i128 + self.pnl(price)
    }
    fn is_healthy(&self, price: u64, m: &Market) -> bool {
        self.equity(price) >= bps(notional(self.size, price), m.params.maintenance_bps as u128) as i128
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
    pub oracle: Box<Account<'info, Oracle>>,
    /// CHECK: verified in oracle::read
    pub instructions: AccountInfo<'info>,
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
}
