/** Typed client for the on-chain program. Used by the app, the API, the tests and the e2e script. */
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import idl from "./idl/solperp.json";
import type { Solperp } from "./idl/types";

export const PROGRAM_ID = new PublicKey(idl.address);
/** Pyth's sponsored SOL/USD push feed (same address on devnet and mainnet). */
export const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

export const MAX_LEVERAGE = 10;
export const MAINTENANCE = 0.05;
export const FEE_RATE = 0.001;

const pda = (...seeds: (string | Uint8Array)[]) =>
  PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" ? new TextEncoder().encode(s) : s)), PROGRAM_ID)[0];
export const MARKET = pda("market");
export const MINT = pda("mint");
export const VAULT = pda("vault");
export const traderPda = (w: PublicKey) => pda("trader", w.toBytes());
export const positionPda = (w: PublicKey, id: BN) => pda("position", w.toBytes(), id.toArrayLike(Buffer, "le", 8));
export const tokenAccount = (w: PublicKey) => getAssociatedTokenAddressSync(MINT, w, true);

export const usd = (n: number) => new BN(Math.round(n * 1e6));
export const sol = (n: number) => new BN(Math.round(n * 1e9));

const readOnlyWallet = { publicKey: PublicKey.default, signTransaction: async () => { throw new Error("read only"); }, signAllTransactions: async () => { throw new Error("read only"); } };
export const getProgram = (c: Connection) =>
  new Program<Solperp>(idl as unknown as Solperp, new AnchorProvider(c, readOnlyWallet as never, { commitment: "confirmed" }));
export type PerpProgram = ReturnType<typeof getProgram>;

// ------------------------------------------------------------------ instructions

export function instructions(p: PerpProgram) {
  const m = p.methods;
  const own = (owner: PublicKey) => ({ owner, market: MARKET, trader: traderPda(owner) });
  const trade = (owner: PublicKey, position: PublicKey) => ({ ...own(owner), position, priceFeed: PYTH_SOL_USD });
  const funds = (owner: PublicKey) => ({ ...own(owner), vault: VAULT, userToken: tokenAccount(owner) });
  const guarded = (caller: PublicKey, wallet: PublicKey) => ({ caller, trader: traderPda(wallet) });
  const meta = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });

  return {
    initMarket: (admin: PublicKey, transferDelay: number, backupDelay: number) =>
      m.initMarket(new BN(transferDelay), new BN(backupDelay)).accounts({ admin, priceFeed: PYTH_SOL_USD }).instruction(),
    setDelays: (admin: PublicKey, transferDelay: number, backupDelay: number) =>
      m.setDelays(new BN(transferDelay), new BN(backupDelay)).accountsPartial({ admin, market: MARKET }).instruction(),
    initTrader: (payer: PublicKey, wallet: PublicKey) => m.initTrader().accounts({ payer, wallet }).instruction(),

    createTokenAccount: (w: PublicKey): TransactionInstruction =>
      createAssociatedTokenAccountIdempotentInstruction(w, tokenAccount(w), w, MINT),
    faucet: (owner: PublicKey) => m.faucet().accountsPartial({ ...own(owner), mint: MINT, userToken: tokenAccount(owner) }).instruction(),
    deposit: (owner: PublicKey, amount: BN) => m.deposit(amount).accountsPartial(funds(owner)).instruction(),
    requestWithdraw: (owner: PublicKey, amount: BN) => m.requestWithdraw(amount).accountsPartial(own(owner)).instruction(),
    cancelWithdraw: (caller: PublicKey, wallet: PublicKey) => m.cancelWithdraw().accountsPartial(guarded(caller, wallet)).instruction(),
    withdraw: (owner: PublicKey, amount: BN) => m.withdraw(amount).accountsPartial(funds(owner)).instruction(),

    open: (owner: PublicKey, a: { id: BN; long: boolean; size: BN; margin: BN; limit?: BN }) =>
      m.openPosition(a.id, a.long, a.size, a.margin, a.limit ?? new BN(0)).accountsPartial(trade(owner, positionPda(owner, a.id))).instruction(),
    close: (owner: PublicKey, position: PublicKey) => m.closePosition().accountsPartial(trade(owner, position)).instruction(),
    addMargin: (owner: PublicKey, position: PublicKey, amount: BN) => m.addMargin(amount).accountsPartial(trade(owner, position)).instruction(),
    removeMargin: (owner: PublicKey, position: PublicKey, amount: BN) => m.removeMargin(amount).accountsPartial(trade(owner, position)).instruction(),
    liquidate: (liquidator: PublicKey, position: PublicKey, owner: PublicKey) =>
      m.liquidate().accountsPartial({ liquidator, liquidatorTrader: traderPda(liquidator), ...trade(owner, position) }).instruction(),

    proposeTransfer: (owner: PublicKey, position: PublicKey, to: PublicKey) => m.proposeTransfer(to).accountsPartial(trade(owner, position)).instruction(),
    acceptTransfer: (receiver: PublicKey, position: PublicKey) =>
      m.acceptTransfer().accountsPartial({ receiver, market: MARKET, trader: traderPda(receiver), position, priceFeed: PYTH_SOL_USD }).instruction(),
    cancelTransfer: (caller: PublicKey, position: PublicKey, owner: PublicKey) =>
      m.cancelTransfer().accountsPartial({ ...guarded(caller, owner), position }).instruction(),

    /** `null` removes the backup (also timelocked). */
    setBackup: (owner: PublicKey, backup: PublicKey | null) => m.setBackup(backup ?? PublicKey.default).accountsPartial(own(owner)).instruction(),
    finalizeBackup: (owner: PublicKey) => m.finalizeBackup().accountsPartial(own(owner)).instruction(),
    cancelBackupChange: (caller: PublicKey, wallet: PublicKey) => m.cancelBackupChange().accountsPartial(guarded(caller, wallet)).instruction(),
    rescue: (caller: PublicKey, wallet: PublicKey, backup: PublicKey, positions: PublicKey[], withCollateral: boolean) =>
      m.rescueToBackup(withCollateral)
        .accountsPartial({ ...guarded(caller, wallet), backupTrader: traderPda(backup) })
        .remainingAccounts(positions.map(meta)).instruction(),
  };
}

// ------------------------------------------------------------------ reads (plain JSON, numbers in SOL / USD)

const orNull = (k: PublicKey) => (k.equals(PublicKey.default) ? null : k.toBase58());

export type Trader = {
  wallet: string; backup: string | null; pendingBackup: string | null; backupReadyAt: number;
  collateral: number; withdrawAmount: number; withdrawReadyAt: number; lastFaucet: number;
};
export type Position = {
  address: string; owner: string; pendingOwner: string | null; transferReadyAt: number;
  long: boolean; size: number; entry: number; margin: number; openedAt: number;
};

type RawTrader = Awaited<ReturnType<PerpProgram["account"]["trader"]["fetch"]>>;
type RawPosition = Awaited<ReturnType<PerpProgram["account"]["position"]["fetch"]>>;

const toTrader = (t: RawTrader): Trader => ({
  wallet: t.wallet.toBase58(), backup: orNull(t.backup), pendingBackup: orNull(t.pendingBackup), backupReadyAt: t.backupReadyAt.toNumber(),
  collateral: t.collateral.toNumber() / 1e6, withdrawAmount: t.withdrawAmount.toNumber() / 1e6,
  withdrawReadyAt: t.withdrawReadyAt.toNumber(), lastFaucet: t.lastFaucet.toNumber(),
});
const toPosition = (address: PublicKey, p: RawPosition): Position => ({
  address: address.toBase58(), owner: p.owner.toBase58(), pendingOwner: orNull(p.pendingOwner), transferReadyAt: p.transferReadyAt.toNumber(),
  long: p.isLong, size: p.size.toNumber() / 1e9, entry: p.entryPrice.toNumber() / 1e6, margin: p.margin.toNumber() / 1e6, openedAt: p.openedAt.toNumber(),
});

export async function fetchTrader(p: PerpProgram, wallet: PublicKey): Promise<Trader | null> {
  const t = await p.account.trader.fetchNullable(traderPda(wallet));
  return t && toTrader(t);
}
/** Traders that registered `backup` as their backup wallet. */
export async function fetchProtected(p: PerpProgram, backup: PublicKey): Promise<Trader[]> {
  const all = await p.account.trader.all([{ memcmp: { offset: 40, bytes: backup.toBase58() } }]);
  return all.map((a) => toTrader(a.account));
}
export async function fetchPositions(p: PerpProgram, by: { owner: PublicKey } | { incomingTo: PublicKey }): Promise<Position[]> {
  const [offset, key] = "owner" in by ? [8, by.owner] : [40, by.incomingTo];
  const all = await p.account.position.all([{ memcmp: { offset, bytes: key.toBase58() } }]);
  return all.map((a) => toPosition(a.publicKey, a.account)).sort((a, b) => b.openedAt - a.openedAt);
}

export type PythPrice = { price: number; conf: number; publishedAt: number };
export function parsePyth(d: Uint8Array): PythPrice {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const scale = 10 ** v.getInt32(89, true);
  return { price: Number(v.getBigInt64(73, true)) * scale, conf: Number(v.getBigUint64(81, true)) * scale, publishedAt: Number(v.getBigInt64(93, true)) };
}
export async function fetchPrice(c: Connection): Promise<PythPrice> {
  const a = await c.getAccountInfo(PYTH_SOL_USD, "confirmed");
  if (!a) throw new Error("Pyth feed not found");
  return parsePyth(a.data);
}

export const pnl = (p: Position, price: number) => (price - p.entry) * p.size * (p.long ? 1 : -1);
export function liquidationPrice(p: Pick<Position, "long" | "entry" | "size" | "margin">) {
  const perUnit = p.margin / p.size;
  return Math.max(0, p.long ? (p.entry - perUnit) / (1 - MAINTENANCE) : (p.entry + perUnit) / (1 + MAINTENANCE));
}
