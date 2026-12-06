//! THROWAWAY SPIKE: private perp position on a MagicBlock Private Ephemeral Rollup (TEE).
//! Proves size/side/entry/liq are unreadable by outside observers while the owner can read them.
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, PERMISSION_SEED, TX_BALANCES_FLAG,
    TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::commit_and_undelegate_accounts;

declare_id!("8i5648DKqVmMpJ4QXGhQ9FeJwScjfyz26mv12giMk7fa");

pub const PPOS_SEED: &[u8] = b"ppos";
/// Max members we ever put in the permission (owner + 1 viewer); rent is pre-funded for this.
pub const MAX_MEMBERS: usize = 2;
const VIEW_FLAGS: u8 = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;

#[ephemeral]
#[program]
pub mod private_position {
    use super::*;

    /// L1: create the empty position PDA and pre-fund it with the rent the ER-side
    /// ephemeral permission account will need.
    pub fn initialize(ctx: Context<Initialize>, slot_id: u64) -> Result<()> {
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.owner.to_account_info(),
                    to: ctx.accounts.position.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(
                EphemeralPermission::size_of(MAX_MEMBERS) as u32,
            ),
        )?;
        let p = &mut ctx.accounts.position;
        p.owner = ctx.accounts.owner.key();
        p.slot_id = slot_id;
        p.bump = ctx.bumps.position;
        Ok(())
    }

    /// L1: delegate the PDA to the TEE validator.
    pub fn delegate(ctx: Context<DelegatePosition>, slot_id: u64) -> Result<()> {
        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        ctx.accounts.delegate_position(
            &ctx.accounts.owner,
            &[PPOS_SEED, ctx.accounts.owner.key().as_ref(), &slot_id.to_le_bytes()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// ER: create the ephemeral permission. Created PRIVATE with only the owner as member,
    /// so there is never a public window.
    pub fn init_permission(ctx: Context<PermissionCtx>) -> Result<()> {
        if ctx.accounts.permission.lamports() > 0 {
            msg!("permission exists");
            return Ok(());
        }
        let p = &ctx.accounts.position;
        let slot = p.slot_id.to_le_bytes();
        let seeds: &[&[u8]] = &[PPOS_SEED, p.owner.as_ref(), &slot, &[p.bump]];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.position.to_account_info(),
            permissioned_account: ctx.accounts.position.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![Member { flags: VIEW_FLAGS, pubkey: p.owner }],
            },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// ER, owner-signed: members = owner + extra_viewers (replaced wholesale).
    pub fn set_privacy(
        ctx: Context<PermissionCtx>,
        is_private: bool,
        extra_viewers: Vec<Pubkey>,
    ) -> Result<()> {
        require!(extra_viewers.len() < MAX_MEMBERS, SpikeError::TooManyViewers);
        let p = &ctx.accounts.position;
        let mut members = vec![Member { flags: VIEW_FLAGS, pubkey: p.owner }];
        for v in extra_viewers {
            members.push(Member { flags: VIEW_FLAGS, pubkey: v });
        }
        let slot = p.slot_id.to_le_bytes();
        let seeds: &[&[u8]] = &[PPOS_SEED, p.owner.as_ref(), &slot, &[p.bump]];
        UpdateEphemeralPermissionCpi {
            payer: ctx.accounts.position.to_account_info(),
            permissioned_account: ctx.accounts.position.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority: ctx.accounts.position.to_account_info(),
            authority_is_signer: false,
            args: EphemeralMembersArgs { is_private, members },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// ER, owner-signed: close the ephemeral permission (refund rent to the PDA).
    pub fn close_permission(ctx: Context<PermissionCtx>) -> Result<()> {
        let p = &ctx.accounts.position;
        let slot = p.slot_id.to_le_bytes();
        let seeds: &[&[u8]] = &[PPOS_SEED, p.owner.as_ref(), &slot, &[p.bump]];
        CloseEphemeralPermissionCpi {
            payer: ctx.accounts.position.to_account_info(),
            permissioned_account: ctx.accounts.position.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority: ctx.accounts.position.to_account_info(),
            authority_is_signer: false,
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// ER, owner-signed. size: 6 decimals of base units; entry_price / margin: 6 decimals USD.
    /// Isolated-margin toy liq: long liq = entry - 0.9 * margin / size, short mirrored.
    pub fn open_position(
        ctx: Context<Trade>,
        long: bool,
        size: u64,
        entry_price: u64,
        margin: u64,
    ) -> Result<()> {
        let p = &mut ctx.accounts.position;
        require!(!p.is_open, SpikeError::AlreadyOpen);
        require!(size > 0, SpikeError::BadSize);
        let delta = (margin as u128 * 9 * 1_000_000 / (10 * size as u128)) as u64;
        p.liq_price = if long { entry_price.saturating_sub(delta) } else { entry_price + delta };
        p.is_open = true;
        p.long = long;
        p.size = size;
        p.entry_price = entry_price;
        p.margin = margin;
        Ok(())
    }

    /// ER, owner-signed: wipe all trade fields so a later commit carries no trade data.
    pub fn close_position(ctx: Context<Trade>) -> Result<()> {
        let p = &mut ctx.accounts.position;
        p.is_open = false;
        p.long = false;
        p.size = 0;
        p.entry_price = 0;
        p.margin = 0;
        p.liq_price = 0;
        Ok(())
    }

    /// ER, owner-signed: commit + undelegate just this PDA.
    pub fn undelegate(ctx: Context<Undelegate>) -> Result<()> {
        ctx.accounts.position.exit(&crate::ID)?;
        let ai = ctx.accounts.position.to_account_info();
        commit_and_undelegate_accounts(
            &ctx.accounts.owner,
            vec![&ai],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
            None,
        )?;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(slot_id: u64)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + PrivatePosition::INIT_SPACE,
        seeds = [PPOS_SEED, owner.key().as_ref(), &slot_id.to_le_bytes()],
        bump
    )]
    pub position: Account<'info, PrivatePosition>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(slot_id: u64)]
pub struct DelegatePosition<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: delegated PDA
    #[account(mut, del, seeds = [PPOS_SEED, owner.key().as_ref(), &slot_id.to_le_bytes()], bump)]
    pub position: AccountInfo<'info>,
    /// CHECK: TEE validator identity
    pub validator: Option<AccountInfo<'info>>,
}

#[derive(Accounts)]
pub struct PermissionCtx<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        has_one = owner,
        seeds = [PPOS_SEED, owner.key().as_ref(), &position.slot_id.to_le_bytes()],
        bump = position.bump
    )]
    pub position: Account<'info, PrivatePosition>,
    /// CHECK: seeds checked; validated by permission program
    #[account(mut, seeds = [PERMISSION_SEED, position.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: AccountInfo<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: AccountInfo<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: AccountInfo<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct Trade<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        has_one = owner,
        seeds = [PPOS_SEED, owner.key().as_ref(), &position.slot_id.to_le_bytes()],
        bump = position.bump
    )]
    pub position: Account<'info, PrivatePosition>,
}

#[commit]
#[derive(Accounts)]
pub struct Undelegate<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        has_one = owner,
        seeds = [PPOS_SEED, owner.key().as_ref(), &position.slot_id.to_le_bytes()],
        bump = position.bump
    )]
    pub position: Account<'info, PrivatePosition>,
}

#[account]
#[derive(InitSpace)]
pub struct PrivatePosition {
    pub owner: Pubkey,
    pub slot_id: u64,
    pub bump: u8,
    pub is_open: bool,
    pub long: bool,
    pub size: u64,
    pub entry_price: u64,
    pub margin: u64,
    pub liq_price: u64,
}

#[error_code]
pub enum SpikeError {
    #[msg("position already open")]
    AlreadyOpen,
    #[msg("size must be > 0")]
    BadSize,
    #[msg("too many viewers")]
    TooManyViewers,
}
