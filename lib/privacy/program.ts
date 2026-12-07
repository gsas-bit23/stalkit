/** Private mode (MagicBlock Private Ephemeral Rollup, TEE): addresses, slot secrets and instruction builders.
 *  Kept out of lib/perp.ts so the public paths stay untouched. Nothing here is secret except the
 *  per-wallet slot secret, which only ever lives in the owner's browser (or a script's memory). */
import { BN } from "@coral-xyz/anchor";
import { sha256 } from "@noble/hashes/sha2.js";
import { PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, type TransactionInstruction } from "@solana/web3.js";
import { agentSessionPda, erLedgerPda, ORACLE, priceFeedOf, PROGRAM_ID, traderPda, VALIDATORS, type Market, type PerpProgram, type PositionRef } from "../perp";

export const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const EPHEMERAL_VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
/** TEE devnet validator (MagicBlock Private ER). */
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const MAX_VIEWERS = 8;
/** Private slots per wallet. Each is one ER commit lock, so keep it small (see ER_COMMIT_MAX_REMAINING). */
export const PRIVATE_SLOT_COUNT = 4;
/** Message the wallet signs once; the signature seeds every private slot. Never sent anywhere. */
export const SLOT_SECRET_MESSAGE = "Stalkit private positions v1\n\nSign to unlock your private position slots on this device. This does not send a transaction and costs nothing.";

const enc = new TextEncoder();
export const PRIVACY_CONFIG = PublicKey.findProgramAddressSync([enc.encode("privacy_config")], PROGRAM_ID)[0];
export const permissionPda = (account: PublicKey) =>
  PublicKey.findProgramAddressSync([enc.encode("permission:"), account.toBytes()], PERMISSION_PROGRAM_ID)[0];

// ------------------------------------------------------------------ slot secrets

/** Per-wallet secret from the wallet's signature of SLOT_SECRET_MESSAGE (ed25519 signatures are deterministic, so it can always be re-derived). */
export const slotSecretFromSignature = (signature: Uint8Array) => sha256(new Uint8Array([...enc.encode("stalkit-private-slots"), ...signature]));
export function slotNonce(secret: Uint8Array, index: number) {
  const i = new Uint8Array(4);
  new DataView(i.buffer).setUint32(0, index, true);
  return sha256(new Uint8Array([...secret, ...i]));
}
/** Must match `privacy::slot_seed` on chain: sha256(owner || nonce). */
export const slotSeed = (owner: PublicKey, nonce: Uint8Array) => sha256(new Uint8Array([...owner.toBytes(), ...nonce]));
export const privateSlotPda = (seed: Uint8Array) => PublicKey.findProgramAddressSync([enc.encode("ppos"), seed], PROGRAM_ID)[0];

export type PrivateSlot = { index: number; nonce: Uint8Array; seed: Uint8Array; address: PublicKey };
export function privateSlots(owner: PublicKey, secret: Uint8Array, count = PRIVATE_SLOT_COUNT): PrivateSlot[] {
  return Array.from({ length: count }, (_, index) => {
    const nonce = slotNonce(secret, index), seed = slotSeed(owner, nonce);
    return { index, nonce, seed, address: privateSlotPda(seed) };
  });
}

// ------------------------------------------------------------------ instructions

const arr = (u: Uint8Array) => Array.from(u);
const meta = (pubkey: PublicKey, isWritable: boolean) => ({ pubkey, isSigner: false, isWritable });

export function privacyInstructions(p: PerpProgram) {
  const m = p.methods;
  return {
    setKeeper: (admin: PublicKey, keeper: PublicKey) =>
      m.setKeeper(keeper).accountsPartial({ admin, privacyConfig: PRIVACY_CONFIG }).instruction(),
    /** L1. `payer` can be any wallet (the app uses the session key). */
    initPrivateSlot: (payer: PublicKey, seed: Uint8Array) =>
      m.initPrivateSlot(arr(seed)).accountsPartial({ payer, position: privateSlotPda(seed) }).instruction(),
    /** L1. kind 0 = Trader, 1 = ErLedger. Adds the permission rent, then delegates to `validator`. */
    delegatePrivateAccount: (owner: PublicKey, kind: 0 | 1, validator: PublicKey = TEE_VALIDATOR) =>
      m.delegatePrivateAccount(kind, validator).accountsPartial({ owner, validatorAllowlist: VALIDATORS, pda: kind === 0 ? traderPda(owner) : erLedgerPda(owner) }).instruction(),
    delegatePrivateSlot: (payer: PublicKey, seed: Uint8Array, validator: PublicKey = TEE_VALIDATOR) =>
      m.delegatePrivateSlot(arr(seed), validator).accountsPartial({ payer, validatorAllowlist: VALIDATORS, pda: privateSlotPda(seed) }).instruction(),
    /** ER. Owner or session key proves the nonce and takes the slot. */
    claimSlot: (signer: PublicKey, owner: PublicKey, slot: PrivateSlot, useAgent = false) =>
      m.erClaimPrivateSlot(arr(slot.nonce)).accountsPartial({ signer, owner, agentSession: useAgent ? agentSessionPda(owner) : null, position: slot.address }).instruction(),
    /** ER. Creates or rewrites the permission of each target. Members = owner + backup + keeper + session key + viewers. */
    setPrivacy: (signer: PublicKey, owner: PublicKey, targets: PublicKey[], viewers: PublicKey[], useAgent = false): Promise<TransactionInstruction> =>
      m.erSetPrivacy(viewers).accountsPartial({
        signer, owner, agentSession: useAgent ? agentSessionPda(owner) : null, trader: traderPda(owner), privacyConfig: PRIVACY_CONFIG,
        permissionProgram: PERMISSION_PROGRAM_ID, ephemeralVault: EPHEMERAL_VAULT_ID, magicProgram: MAGIC_PROGRAM_ID,
      }).remainingAccounts(targets.flatMap((t) => [meta(t, true), meta(permissionPda(t), true)])).instruction(),
    /** ER. Permissionless: any wallet whose own Trader is delegated to the same ER; the fee goes to that Trader.
     *  A non-member can call it blind with guessed (owner, market); every miss fails with `NotLiquidatable`. */
    erLiquidate: (liquidator: PublicKey, owner: PublicKey, position: PositionRef) =>
      m.erLiquidate().accountsPartial({
        liquidator, owner, market: new PublicKey(position.market), position: new PublicKey(position.address),
        trader: traderPda(owner), erLedger: erLedgerPda(owner), liquidatorTrader: traderPda(liquidator),
        oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: priceFeedOf(position.market, "er"),
      }).instruction(),
    /** Return data = 1 byte, 1 if `position` is liquidatable at `market`'s trustless price. Needs no owner. */
    isLiquidatable: (position: PositionRef, venue: "er" | "l1" = "er") =>
      m.isLiquidatable().accountsPartial({
        market: new PublicKey(position.market), position: new PublicKey(position.address),
        oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: priceFeedOf(position.market, venue),
      }).instruction(),
  };
}

/** Same as `ix.erOpen` but for a claimed private slot (the `id` arg is only stored, not used for the address). */
export const erOpenPrivate = (p: PerpProgram, signer: PublicKey, owner: PublicKey, market: Market, slot: PublicKey, a: { long: boolean; size: BN; margin: BN; limit?: BN }, useAgent = false) =>
  p.methods.erOpenPosition(new BN(0), a.long, a.size, a.margin, a.limit ?? new BN(0)).accountsPartial({
    signer, owner, agentSession: useAgent ? agentSessionPda(owner) : null, market: new PublicKey(market.address),
    trader: traderPda(owner), erLedger: erLedgerPda(owner), position: slot, oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
    priceFeed: priceFeedOf(market.address, "er"),
  }).instruction();
