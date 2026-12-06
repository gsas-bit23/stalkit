//! Private mode on a MagicBlock Private Ephemeral Rollup (TEE).
//!
//! While a session is delegated to the TEE validator, every account that holds trade data (Trader,
//! ErLedger, private Position slots) gets an ephemeral permission that is created PRIVATE. Only its
//! members can read the account or see the transactions that touch it. Members are rebuilt from
//! scratch on every update: owner, current backup (so rescue works), the protocol keeper (so
//! liquidations work), the active session key (so 1-click trading works) and up to MAX_VIEWERS
//! wallets the owner chose to reveal to.
//!
//! Private Position slots are not derived from the wallet. Their seed is
//! `sha256(owner || nonce)`, where only the owner knows `nonce` (the app derives it from a wallet
//! signature). The seed and its bump are stored in a 33-byte trailer after the normal `Position`
//! layout, so every existing ER instruction works on them unchanged and the program can sign for
//! them when it creates their permission.
use crate::{ErLedger, PerpError, Position, Trader};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::access_control::instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};
use ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID;

pub const PRIVATE_SLOT_SEED: &[u8] = b"ppos";
pub const PRIVACY_CONFIG_SEED: &[u8] = b"privacy_config";
/// Wallets the owner may reveal positions to, on top of owner, backup, keeper and session key.
pub const MAX_VIEWERS: usize = 8;
pub const MAX_MEMBERS: usize = 4 + MAX_VIEWERS;
pub const VIEW_FLAGS: u8 = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
/// Discriminator + Position + seed hash (32) + bump (1).
pub const PRIVATE_SLOT_SPACE: usize = 8 + Position::INIT_SPACE + 33;
const TRAILER: usize = 8 + Position::INIT_SPACE;

/// Lamports an account needs, on top of its own rent, so it can pay for its permission on the ER.
pub fn permission_rent() -> u64 {
    ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(MAX_MEMBERS) as u32)
}

pub fn slot_seed(owner: &Pubkey, nonce: &[u8; 32]) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[owner.as_ref(), nonce]).to_bytes()
}

/// `Some((seed, bump))` if `ai` is a private Position slot of this program.
pub fn private_slot_seed(ai: &AccountInfo<'_>) -> Option<([u8; 32], u8)> {
    if ai.owner != &crate::ID || ai.data_len() != PRIVATE_SLOT_SPACE {
        return None;
    }
    let d = ai.try_borrow_data().ok()?;
    let seed: [u8; 32] = d[TRAILER..TRAILER + 32].try_into().ok()?;
    let bump = d[TRAILER + 32];
    drop(d);
    let key = Pubkey::create_program_address(&[PRIVATE_SLOT_SEED, &seed, &[bump]], &crate::ID).ok()?;
    (key == *ai.key).then_some((seed, bump))
}

pub fn is_private_slot(ai: &AccountInfo) -> bool {
    private_slot_seed(ai).is_some()
}

pub fn write_trailer(ai: &AccountInfo, seed: &[u8; 32], bump: u8) -> Result<()> {
    let mut d = ai.try_borrow_mut_data()?;
    d[TRAILER..TRAILER + 32].copy_from_slice(seed);
    d[TRAILER + 32] = bump;
    Ok(())
}

/// Owner, backup, keeper, session key, then viewers. Duplicates and the default key are dropped.
pub fn build_members(trader: &Trader, keeper: Pubkey, agent: Option<Pubkey>, viewers: &[Pubkey]) -> Result<Vec<Member>> {
    require!(viewers.len() <= MAX_VIEWERS, PerpError::TooManyViewers);
    let mut keys: Vec<Pubkey> = vec![trader.wallet, trader.backup, keeper];
    keys.extend(agent);
    keys.extend_from_slice(viewers);
    let mut out: Vec<Member> = Vec::with_capacity(keys.len());
    for k in keys {
        if k != Pubkey::default() && !out.iter().any(|m| m.pubkey == k) {
            out.push(Member { flags: VIEW_FLAGS, pubkey: k });
        }
    }
    Ok(out)
}

pub struct PermissionPrograms<'a, 'info> {
    pub permission_program: &'a AccountInfo<'info>,
    pub vault: &'a AccountInfo<'info>,
    pub magic_program: &'a AccountInfo<'info>,
}

/// Creates the permission (private) or replaces its member list. The account pays its own
/// permission rent out of the lamports topped up before delegation, and signs with its seeds.
pub fn upsert_permission<'info>(
    target: &AccountInfo<'info>,
    permission: &AccountInfo<'info>,
    p: &PermissionPrograms<'_, 'info>,
    seeds: &[&[u8]],
    members: Vec<Member>,
) -> Result<()> {
    let (expected, _) = EphemeralPermission::find_pda(target.key);
    require_keys_eq!(*permission.key, expected, PerpError::BadPermission);
    require_keys_eq!(*p.permission_program.key, PERMISSION_PROGRAM_ID, PerpError::BadPermission);
    let args = EphemeralMembersArgs { is_private: true, members };
    if permission_exists(permission) {
        UpdateEphemeralPermissionCpi {
            payer: target.clone(),
            permissioned_account: target.clone(),
            permission: permission.clone(),
            vault: p.vault.clone(),
            magic_program: p.magic_program.clone(),
            permission_program: p.permission_program.clone(),
            authority: target.clone(),
            authority_is_signer: false,
            args,
        }
        .invoke_signed(&[seeds])?;
    } else {
        CreateEphemeralPermissionCpi {
            payer: target.clone(),
            permissioned_account: target.clone(),
            permission: permission.clone(),
            vault: p.vault.clone(),
            magic_program: p.magic_program.clone(),
            permission_program: p.permission_program.clone(),
            args,
        }
        .invoke_signed(&[seeds])?;
    }
    Ok(())
}

/// Which of the owner's accounts `ai` is, with the seeds the program signs for it with.
pub enum Target {
    Trader,
    Ledger(u8),
    Slot([u8; 32], u8),
}

pub fn classify<'info>(ai: &'info AccountInfo<'info>, owner: &Pubkey, trader_key: &Pubkey) -> Result<Target> {
    if ai.key == trader_key {
        return Ok(Target::Trader);
    }
    if let Some((seed, bump)) = private_slot_seed(ai) {
        let p: Account<'info, Position> = Account::try_from(ai)?;
        require_keys_eq!(p.owner, *owner, PerpError::Unauthorized);
        return Ok(Target::Slot(seed, bump));
    }
    let l: Account<'info, ErLedger> = Account::try_from(ai)?;
    require_keys_eq!(l.owner, *owner, PerpError::Unauthorized);
    let expected = Pubkey::create_program_address(&[b"er_ledger", owner.as_ref(), &[l.bump]], &crate::ID)
        .map_err(|_| error!(PerpError::BadPermission))?;
    require_keys_eq!(expected, *ai.key, PerpError::BadPermission);
    Ok(Target::Ledger(l.bump))
}

/// Ephemeral accounts hold 0 lamports on the ER (their rent sits in the ephemeral vault), so existence
/// is "owned by the Permission Program and has data".
pub fn permission_exists(permission: &AccountInfo) -> bool {
    permission.owner == &PERMISSION_PROGRAM_ID && permission.data_len() > 0
}

/// A permission account that exists on this ER means the session is private.
pub fn is_private_session(permission: &AccountInfo) -> bool {
    permission_exists(permission)
}
