//! Prices. One entry point, [`read_price`], enforces feed identity, account owner, staleness and
//! confidence for every kind of price source, so every instruction that needs a price gets the same checks.
//!
//! Sources, per market (`Market.oracle_cfg.kind`, fixed when the market is created):
//!
//! * `PythPull` (every real market). Trustless: no Stalkit server is involved.
//!   - Pyth receiver `PriceUpdateV2` (owner `rec5EK…`), the same account type on Solana and inside a
//!     MagicBlock ER (the ER clones the Solana account and keeps it in sync). The receiver only creates
//!     these after checking Wormhole guardian signatures; we additionally require
//!     `VerificationLevel::Full`, the market's Pyth feed id, an age limit and a confidence bound.
//!     Pyth's sponsored push-oracle PDAs (shard 0) are such accounts, and so is any update anyone posts.
//!   - MagicBlock real-time oracle (`PriCems…`): Pyth Lazer prices written into
//!     PDA(["price_feed", "pyth-lazer", <lazer id as decimal string>]) by MagicBlock's pusher, ONLY inside
//!     ERs. Identity = the PDA address (checked here), owner = PriCems. The account's exponent field is
//!     wrong, so the exponent comes from the market (set together with the Lazer id). Trust: MagicBlock's
//!     pusher key; PriCems does not verify Lazer signatures on chain (see STATUS.md "Decentralization").
//! * `SignedDemo` (ONLY the devnet liquidation demo market PRIVTEST). Prices signed by our server's
//!   ORACLE_SIGNER key and carried as an Ed25519 instruction. Not trustless, never used by real markets.
//!
//! `Venue` says which sources an instruction accepts: Solana instructions take Pyth receiver accounts only;
//! ER instructions take the Lazer feed when the market has one (so a trader cannot pick the older of two
//! valid prices), else the cloned Pyth receiver account.
//!
//! Signed message (SignedDemo only), little endian, 109 bytes (the client side is lib/oracle.ts):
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

pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
pub const MAGICBLOCK_ORACLE: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/// sha256("account:PriceUpdateV2")[..8]
const PRICE_UPDATE_V2: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
/// sha256("account:PriceUpdateV3")[..8], the MagicBlock oracle's account (same layout as V2)
const PRICE_UPDATE_V3: [u8; 8] = [234, 161, 14, 36, 172, 239, 15, 232];

/// Oldest Pyth receiver price accepted by default, seconds. A market can be given its own limit with
/// `set_max_price_age` (MIN_PRICE_AGE..=MAX_PRICE_AGE). Kept short because anyone may post any verified update:
/// the longer the window, the more a trader can pick a favourable past price against the pool.
pub const PYTH_MAX_AGE: i64 = 15;
pub const MIN_PRICE_AGE: u16 = 5;
pub const MAX_PRICE_AGE: u16 = 60;
/// Oldest MagicBlock Lazer price accepted, seconds (the pusher writes every ~50–200 ms).
pub const LAZER_MAX_AGE: i64 = 10;
/// How far a publish time may be ahead of this validator's clock. ER clocks and Solana's can differ
/// by a few seconds, so a small tolerance; anything further is rejected as bogus.
pub const MAX_FUTURE: i64 = 10;
/// conf / price at most 1%
pub const MAX_CONF_BPS: u128 = 100;
pub const MIN_EXPO: i32 = -18;

pub const KIND_PYTH_PULL: u8 = 0;
pub const KIND_SIGNED_DEMO: u8 = 1;

const ED25519: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
const DOMAIN: &[u8; 17] = b"stalkit-devnet-v1";
const MSG_LEN: usize = 109;
/// One signature whose key (at 16), signature (at 48) and message (at 112) are all inside this same
/// instruction (0xffff). Anything else could make the Ed25519 program check different bytes than we read.
const HEADER: [u8; 16] = [1, 0, 48, 0, 0xff, 0xff, 16, 0, 0xff, 0xff, 112, 0, MSG_LEN as u8, 0, 0xff, 0xff];
const MSG: usize = 112;

#[derive(Clone, Copy)]
pub struct Price {
    /// USD per whole token, `PRICE_DECIMALS` decimals
    pub price: u64,
    /// confidence half-width, same scale
    pub conf: u64,
    /// unix seconds the source published this price
    pub publish_time: i64,
    /// From a Pyth receiver account, which the caller can choose (any verified update for the feed), so it
    /// must never be older than the last one this market used. Lazer and signed prices are not tracked.
    pub pyth: bool,
}

impl Price {
    /// Price a trader pays / receives: the confidence interval always goes against the trader.
    pub fn exec(&self, buying: bool) -> u64 {
        if buying { self.price + self.conf } else { self.price - self.conf }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Venue {
    /// Solana base layer: Pyth receiver accounts only.
    L1,
    /// Inside an ER: the market's Lazer feed if it has one, otherwise the (cloned) Pyth receiver account.
    Er,
    /// Either source, picked by the account passed: read-only simulations (quote_price, is_liquidatable) and
    /// the transfer health gates, which price no payout. Never used where a price moves funds;
    /// remove_margin uses read_margin_price, which picks the source itself.
    Any,
}

/// Raw fields of a PriceUpdateV2-layout account.
pub struct Feed {
    pub full: bool,
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub expo: i32,
    pub publish_time: i64,
}

/// Layout: disc 8 | write_authority 32 | verification_level (0 = Partial{u8}, 1 = Full) |
/// feed_id 32 | price i64 | conf u64 | exponent i32 | publish_time i64 | ...
pub fn parse(data: &[u8], disc: &[u8; 8]) -> Result<Feed> {
    require!(data.len() >= 8 + 32 + 2 && data[..8] == *disc, PerpError::BadOracle);
    let (full, mut o) = match data[40] {
        0 => (false, 42),
        1 => (true, 41),
        _ => return err!(PerpError::BadOracle),
    };
    require!(data.len() >= o + 32 + 8 + 8 + 4 + 8, PerpError::BadOracle);
    let feed_id: [u8; 32] = data[o..o + 32].try_into().unwrap();
    o += 32;
    let rd = |o: usize| -> [u8; 8] { data[o..o + 8].try_into().unwrap() };
    let price = i64::from_le_bytes(rd(o));
    let conf = u64::from_le_bytes(rd(o + 8));
    let expo = i32::from_le_bytes(data[o + 16..o + 20].try_into().unwrap());
    let publish_time = i64::from_le_bytes(rd(o + 20));
    Ok(Feed { full, feed_id, price, conf, expo, publish_time })
}

/// Shared checks for every trustless source: age (both directions), positive price, confidence,
/// and an overflow-free conversion to `PRICE_DECIMALS`.
pub fn check(price: i64, conf: u64, expo: i32, publish_time: i64, now: i64, max_age: i64) -> Result<Price> {
    require!(publish_time <= now.saturating_add(MAX_FUTURE), PerpError::StalePrice);
    require!(now.saturating_sub(publish_time) <= max_age, PerpError::StalePrice);
    require!(price > 0, PerpError::BadOracle);
    require!(conf as u128 * crate::BPS <= price as u128 * MAX_CONF_BPS, PerpError::PriceUncertain);
    let out = Price { price: normalize(price as u64, expo)?, conf: normalize(conf, expo)?, publish_time, pyth: false };
    require!(out.price > 0, PerpError::BadOracle);
    Ok(out)
}

/// The market's own Pyth age limit, or the default.
pub fn max_age(market: &Market) -> i64 {
    match market.oracle_cfg.max_age { 0 => PYTH_MAX_AGE, a => a as i64 }
}

/// Records the newest Pyth price a market has used. Call it wherever the market is writable.
pub fn mark_used(market: &mut Market, p: &Price) {
    if p.pyth && p.publish_time > market.oracle_cfg.last_publish_time {
        market.oracle_cfg.last_publish_time = p.publish_time;
    }
}

/// `v * 10^expo` with `PRICE_DECIMALS` decimals. Exponents outside [-18, 0] are rejected; results that do
/// not fit a u64 are an error, never a wrap.
pub fn normalize(v: u64, expo: i32) -> Result<u64> {
    require!((MIN_EXPO..=0).contains(&expo), PerpError::BadOracle);
    let shift = expo + PRICE_DECIMALS;
    let v = v as u128;
    let out = if shift < 0 {
        v / 10u128.pow((-shift) as u32)
    } else {
        v.checked_mul(10u128.pow(shift as u32)).ok_or(error!(PerpError::BadOracle))?
    };
    u64::try_from(out).map_err(|_| error!(PerpError::BadOracle))
}

/// `id` as decimal ASCII (the MagicBlock oracle's seed), without pulling in core::fmt.
fn decimal(mut id: u32, buf: &mut [u8; 10]) -> &[u8] {
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (id % 10) as u8;
        id /= 10;
        if id == 0 {
            return &buf[i..];
        }
    }
}
/// The address the MagicBlock oracle uses for Lazer feed `id`.
pub fn lazer_address(id: u32, bump: u8) -> Result<Pubkey> {
    let mut b = [0u8; 10];
    Pubkey::create_program_address(&[b"price_feed", b"pyth-lazer", decimal(id, &mut b), &[bump]], &MAGICBLOCK_ORACLE).map_err(|_| error!(PerpError::BadOracle))
}
pub fn find_lazer_address(id: u32) -> (Pubkey, u8) {
    let mut b = [0u8; 10];
    Pubkey::find_program_address(&[b"price_feed", b"pyth-lazer", decimal(id, &mut b)], &MAGICBLOCK_ORACLE)
}

/// The one price check. `signed` is only consulted for `SignedDemo` markets.
pub fn read_price(market: &Account<Market>, feed: &AccountInfo, signed: (&AccountInfo, &Account<Oracle>), now: i64, venue: Venue) -> Result<Price> {
    let cfg = market.oracle_cfg;
    match cfg.kind {
        KIND_SIGNED_DEMO => read_signed(signed.0, signed.1, market, now),
        KIND_PYTH_PULL => {
            let lazer = cfg.lazer_id != 0;
            let use_lazer = match venue {
                Venue::L1 => false,
                Venue::Er => lazer,
                Venue::Any => lazer && *feed.owner == MAGICBLOCK_ORACLE,
            };
            if use_lazer {
                require!(*feed.owner == MAGICBLOCK_ORACLE, PerpError::WrongFeedOwner);
                require!(feed.key() == lazer_address(cfg.lazer_id, cfg.lazer_bump)?, PerpError::WrongFeed);
                let f = parse(&feed.try_borrow_data()?, &PRICE_UPDATE_V3)?;
                require!(f.full, PerpError::NotFullyVerified);
                // The account's exponent is wrong (MagicBlock docs); the market's is used.
                check(f.price, f.conf, cfg.lazer_expo as i32, f.publish_time, now, LAZER_MAX_AGE)
            } else {
                require!(*feed.owner == PYTH_RECEIVER, PerpError::WrongFeedOwner);
                let f = parse(&feed.try_borrow_data()?, &PRICE_UPDATE_V2)?;
                require!(f.feed_id == market.params.feed_id, PerpError::WrongFeed);
                require!(f.full, PerpError::NotFullyVerified);
                let p = check(f.price, f.conf, f.expo, f.publish_time, now, max_age(market))?;
                // Any verified update for this feed is accepted, so a trader could pass an older one than
                // the market has already seen. Prices on a market only move forward in time.
                require!(f.publish_time >= cfg.last_publish_time, PerpError::PriceWentBack);
                Ok(Price { pyth: true, ..p })
            }
        }
        _ => err!(PerpError::BadOracle),
    }
}

/// Price for instructions that run on both layers with a read-only market (remove_margin). The trader must not
/// choose the source, so for a market with a Lazer feed the caller passes that feed too (checked by address and
/// owner): a fresh Lazer price is used whenever one exists (inside an ER), otherwise the Pyth receiver account.
pub fn read_margin_price(market: &Account<Market>, feed: &AccountInfo, lazer: &AccountInfo, signed: (&AccountInfo, &Account<Oracle>), now: i64) -> Result<Price> {
    let cfg = market.oracle_cfg;
    if cfg.kind == KIND_PYTH_PULL && cfg.lazer_id != 0 {
        require!(lazer.key() == lazer_address(cfg.lazer_id, cfg.lazer_bump)?, PerpError::WrongFeed);
        if *lazer.owner == MAGICBLOCK_ORACLE {
            if let Ok(p) = read_price(market, lazer, signed, now, Venue::Er) {
                return Ok(p);
            }
        }
    }
    read_price(market, feed, signed, now, Venue::L1)
}

/// SignedDemo only: the price signed for `market` in this transaction by `Oracle.signer`.
fn read_signed(instructions: &AccountInfo, oracle: &Account<Oracle>, market: &Account<Market>, now: i64) -> Result<Price> {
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

    // The devnet clock can run a few seconds behind the mainnet publish time, so a small future tolerance.
    require!(published <= now.saturating_add(MAX_FUTURE), PerpError::StalePrice);
    require!(now.saturating_sub(published) <= oracle.max_price_age, PerpError::StalePrice);
    require!(price > 0 && (-12..=0).contains(&expo), PerpError::BadOracle);
    require!(conf as u128 * 10_000 <= price as u128 * MAX_CONF_BPS, PerpError::PriceUncertain);
    let out = Price { price: normalize(price as u64, expo)?, conf: normalize(conf, expo)?, publish_time: published, pyth: false };
    require!(out.price > 0, PerpError::BadOracle);
    Ok(out)
}
