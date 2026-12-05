//! Reads mainnet Pyth prices relayed by a signed oracle.
//!
//! The oracle server reads Pyth's mainnet price account and signs the numbers with the key stored in
//! `Oracle.signer`. The trader puts that signature in the same transaction as an instruction of Solana's
//! Ed25519 program, which fails the whole transaction if the signature is wrong. Here we only have to find
//! that instruction and check who signed what.
//!
//! Signed message, little endian, 109 bytes (the client side is lib/oracle.ts):
//!
//! | offset | size | field                                 |
//! |--------|------|---------------------------------------|
//! | 0      | 17   | "stalkit-devnet-v1"                   |
//! | 17     | 32   | market account of this program        |
//! | 49     | 32   | Pyth feed id                          |
//! | 81     | 8    | price, i64                            |
//! | 89     | 8    | conf, u64                             |
//! | 97     | 4    | expo, i32                             |
//! | 101    | 8    | publish_time, i64, unix seconds       |
use crate::{Market, Oracle, PerpError, PRICE_DECIMALS};
use anchor_lang::{prelude::*, solana_program::sysvar::instructions::{self, load_instruction_at_checked}};

const ED25519: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
const DOMAIN: &[u8; 17] = b"stalkit-devnet-v1";
const MSG_LEN: usize = 109;
/// One signature whose key (at 16), signature (at 48) and message (at 112) are all inside this same
/// instruction (0xffff). Anything else could make the Ed25519 program check different bytes than we read.
const HEADER: [u8; 16] = [1, 0, 48, 0, 0xff, 0xff, 16, 0, 0xff, 0xff, 112, 0, MSG_LEN as u8, 0, 0xff, 0xff];
const MSG: usize = 112;
pub const MAX_CONF_BPS: u128 = 100;

#[derive(Clone, Copy)]
pub struct Price {
    /// USD per whole token, `PRICE_DECIMALS` decimals
    pub price: u64,
    /// confidence half-width, same scale
    pub conf: u64,
}

impl Price {
    /// Price a trader pays / receives: the confidence interval always goes against the trader.
    pub fn exec(&self, buying: bool) -> u64 {
        if buying { self.price + self.conf } else { self.price - self.conf }
    }
}

/// The price signed for `market` in this transaction. A transaction may carry prices for several markets.
pub fn read(instructions: &AccountInfo, oracle: &Account<Oracle>, market: &Account<Market>, now: i64) -> Result<Price> {
    require_keys_eq!(*instructions.key, instructions::ID, PerpError::BadOracle);
    let expected = Pubkey::create_program_address(&[b"oracle", &[oracle.bump]], &crate::ID).map_err(|_| error!(PerpError::BadOracle))?;
    require_keys_eq!(oracle.key(), expected, PerpError::BadOracle);
    let mut i = 0;
    let d = loop {
        // Past the last instruction: nothing here was signed for this market.
        let ix = load_instruction_at_checked(i, instructions).map_err(|_| error!(PerpError::BadOracle))?;
        i += 1;
        let d = ix.data;
        if ix.program_id == ED25519
            && d.len() == MSG + MSG_LEN
            && d[..16] == HEADER
            && d[16..48] == oracle.signer.to_bytes()
            && d[MSG..MSG + 17] == *DOMAIN
            && d[MSG + 17..MSG + 49] == market.key().to_bytes()
            && d[MSG + 49..MSG + 81] == market.params.feed_id
        {
            break d;
        }
    };
    let d = &d[MSG + 81..];
    let price = i64::from_le_bytes(d[..8].try_into().unwrap());
    let conf = u64::from_le_bytes(d[8..16].try_into().unwrap());
    let expo = i32::from_le_bytes(d[16..20].try_into().unwrap());
    let published = i64::from_le_bytes(d[20..28].try_into().unwrap());

    // Both directions: the devnet clock can run a few seconds behind the mainnet publish time.
    require!(now.abs_diff(published) <= oracle.max_price_age as u64, PerpError::StalePrice);
    require!(price > 0 && (-12..=0).contains(&expo), PerpError::BadOracle);
    require!(conf as u128 * 10_000 <= price as u128 * MAX_CONF_BPS, PerpError::PriceUncertain);

    let shift = expo + PRICE_DECIMALS;
    let scale = |v: u128| -> Result<u64> {
        let v = if shift < 0 { v / 10u128.pow(-shift as u32) } else { v * 10u128.pow(shift as u32) };
        u64::try_from(v).map_err(|_| error!(PerpError::BadOracle))
    };
    let out = Price { price: scale(price as u128)?, conf: scale(conf as u128)? };
    require!(out.price > 0, PerpError::BadOracle);
    Ok(out)
}
