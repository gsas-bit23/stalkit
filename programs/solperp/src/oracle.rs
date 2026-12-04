//! Minimal reader for Pyth `PriceUpdateV2` accounts (the sponsored SOL/USD push feed).
//!
//! We parse the account by hand instead of pulling in the receiver SDK: it keeps the binary
//! (and so the deploy rent) small. The checks are the same ones the SDK makes: owner program,
//! discriminator, *full* Wormhole verification, feed id, and staleness - plus a confidence limit.
use crate::PerpError;
use anchor_lang::prelude::*;

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// SOL/USD feed id
pub const SOL_USD: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39,
    0x2a, 0x0d, 0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
/// sha256("account:PriceUpdateV2")[..8]
const DISC: [u8; 8] = [0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd];

pub const MAX_AGE_SECS: i64 = 120;
pub const MAX_CONF_BPS: u128 = 100;

#[derive(Clone, Copy)]
pub struct Price {
    /// USD per SOL, 6 decimals
    pub price: u64,
    /// confidence half-width, 6 decimals
    pub conf: u64,
}

impl Price {
    /// Price a trader pays / receives: the confidence interval always goes against the trader.
    pub fn exec(&self, buying: bool) -> u64 {
        if buying { self.price + self.conf } else { self.price - self.conf }
    }
}

pub fn read(ai: &AccountInfo, now: i64) -> Result<Price> {
    require_keys_eq!(*ai.owner, PYTH_RECEIVER, PerpError::BadOracle);
    let d = ai.try_borrow_data()?;
    // disc 8 | write_authority 32 | verification 1 (1 = Full) | feed_id 32 |
    // price i64 | conf u64 | expo i32 | publish_time i64 | ...
    require!(d.len() >= 101 && d[..8] == DISC && d[40] == 1 && d[41..73] == SOL_USD, PerpError::BadOracle);
    let price = i64::from_le_bytes(d[73..81].try_into().unwrap());
    let conf = u64::from_le_bytes(d[81..89].try_into().unwrap());
    let expo = i32::from_le_bytes(d[89..93].try_into().unwrap());
    let published = i64::from_le_bytes(d[93..101].try_into().unwrap());

    require!(now.saturating_sub(published) <= MAX_AGE_SECS, PerpError::StalePrice);
    require!(price > 0 && (-12..=0).contains(&expo), PerpError::BadOracle);
    require!(conf as u128 * 10_000 <= price as u128 * MAX_CONF_BPS, PerpError::PriceUncertain);

    let scale = |v: u128| -> u128 {
        if expo < -6 { v / 10u128.pow((-6 - expo) as u32) } else { v * 10u128.pow((expo + 6) as u32) }
    };
    let out = Price { price: scale(price as u128) as u64, conf: scale(conf as u128) as u64 };
    require!(out.price > 0, PerpError::BadOracle);
    Ok(out)
}
