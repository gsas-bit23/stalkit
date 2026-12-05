//! Minimal reader for Pyth `PriceUpdateV2` accounts (Pyth's on-chain push feeds).
//!
//! We parse the account by hand instead of pulling in the receiver SDK: it keeps the binary
//! (and so the deploy rent) small. The checks are the same ones the SDK makes: owner program,
//! discriminator, *full* Wormhole verification, feed id, and staleness - plus a confidence limit.
use crate::{PerpError, PRICE_DECIMALS};
use anchor_lang::prelude::*;

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// sha256("account:PriceUpdateV2")[..8]
const DISC: [u8; 8] = [0x22, 0xf1, 0x23, 0x63, 0x9d, 0x7e, 0xf4, 0xcd];

/// Devnet push feeds are only refreshed every ~5 minutes, so 15 minutes rides out missed updates.
/// A real deployment needs a fresh pull update in the same transaction and a window of seconds.
#[constant]
pub const MAX_AGE_SECS: i64 = 900;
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

/// Everything except freshness: owner, discriminator, full verification, the market's feed id, confidence.
pub fn parse(ai: &AccountInfo, feed_id: &[u8; 32]) -> Result<(Price, i64)> {
    require_keys_eq!(*ai.owner, PYTH_RECEIVER, PerpError::BadOracle);
    let d = ai.try_borrow_data()?;
    // disc 8 | write_authority 32 | verification 1 (1 = Full) | feed_id 32 |
    // price i64 | conf u64 | expo i32 | publish_time i64 | ...
    require!(d.len() >= 101 && d[..8] == DISC && d[40] == 1 && d[41..73] == *feed_id, PerpError::BadOracle);
    let price = i64::from_le_bytes(d[73..81].try_into().unwrap());
    let conf = u64::from_le_bytes(d[81..89].try_into().unwrap());
    let expo = i32::from_le_bytes(d[89..93].try_into().unwrap());
    let published = i64::from_le_bytes(d[93..101].try_into().unwrap());

    require!(price > 0 && (-12..=0).contains(&expo), PerpError::BadOracle);
    require!(conf as u128 * 10_000 <= price as u128 * MAX_CONF_BPS, PerpError::PriceUncertain);

    let shift = expo + PRICE_DECIMALS;
    let scale = |v: u128| -> Result<u64> {
        let v = if shift < 0 { v / 10u128.pow(-shift as u32) } else { v * 10u128.pow(shift as u32) };
        u64::try_from(v).map_err(|_| error!(PerpError::BadOracle))
    };
    let out = Price { price: scale(price as u128)?, conf: scale(conf as u128)? };
    require!(out.price > 0, PerpError::BadOracle);
    Ok((out, published))
}

pub fn read(ai: &AccountInfo, feed_id: &[u8; 32], now: i64) -> Result<Price> {
    let (price, published) = parse(ai, feed_id)?;
    require!(now.saturating_sub(published) <= MAX_AGE_SECS, PerpError::StalePrice);
    Ok(price)
}
