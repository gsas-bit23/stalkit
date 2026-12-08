/** Typed client for the on-chain program. Used by the app, the API, the tests and the e2e script. */
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import BN from "bn.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import idl from "./idl/solperp.json";
import type { Solperp } from "./idl/types";
import catalog from "./markets.json";
import { fetchSigned, localTime } from "./oracle";
import { feedStatus, lazerFeedAccount, priceFeedFor, type OracleKind, type Venue } from "./price-feeds";

export const PROGRAM_ID = new PublicKey(idl.address);

const INIT_TRADER = Buffer.from(idl.instructions.find((i) => i.name === "init_trader")!.discriminator);
/** Drops init_trader instructions whose trader account already exists. The app adds one when it has not loaded the
 *  account yet; sent anyway, it fails the whole transaction ("account already in use"). */
export async function dropExistingInits(connection: Pick<Connection, "getMultipleAccountsInfo">, ixs: TransactionInstruction[]) {
  const inits = ixs.filter((x) => x.programId.equals(PROGRAM_ID) && Buffer.from(x.data).subarray(0, 8).equals(INIT_TRADER));
  if (!inits.length) return ixs;
  const infos = await connection.getMultipleAccountsInfo(inits.map((x) => x.keys[2].pubkey), "confirmed");
  const skip = new Set(inits.filter((_, i) => infos[i]));
  return skip.size ? ixs.filter((x) => !skip.has(x)) : ixs;
}

const pda = (...seeds: (string | Uint8Array)[]) =>
  PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" ? new TextEncoder().encode(s) : s)), PROGRAM_ID)[0];
const u16 = (n: number) => new BN(n).toArrayLike(Buffer, "le", 2);
export const PROTOCOL = pda("protocol");
/** Who may sign prices, and how old they may be. */
export const ORACLE = pda("oracle");
/** Owns the mint and the vault. Only ever a signer. */
export const AUTHORITY = pda("market");
export const marketPda = (index: number) => pda("market", u16(index));
export const MINT = pda("mint");
/** Admin-set list of ER validators accounts may be delegated to (set_validators). */
export const VALIDATORS = pda("validators");
export const VAULT = pda("vault");
export const traderPda = (w: PublicKey) => pda("trader", w.toBytes());
export const agentSessionPda = (w: PublicKey) => pda("agent", w.toBytes());
export const erLedgerPda = (w: PublicKey) => pda("er_ledger", w.toBytes());
export const positionPda = (w: PublicKey, id: BN) => pda("position", w.toBytes(), id.toArrayLike(Buffer, "le", 8));
const PRIVACY_CONFIG_PDA = pda("privacy_config");

// ------------------------------------------------------------------ timelocked admin changes

/** programs/solperp/src/lib.rs ADMIN_DELAY: seconds between propose_change and apply_change. */
export const ADMIN_DELAY = 86_400;
/** A change that weakens a protection or moves the admin role; it waits ADMIN_DELAY in a public proposal. */
export type AdminChange =
  | { delays: { transferDelay: BN; backupDelay: BN } }
  | { validators: { validators: PublicKey[] } }
  | { keeper: { keeper: PublicKey } }
  | { admin: { admin: PublicKey } }
  | { maxPriceAge: { market: number; maxAge: number } };
export const adminChange = {
  delays: (transferDelay: number, backupDelay: number): AdminChange => ({ delays: { transferDelay: new BN(transferDelay), backupDelay: new BN(backupDelay) } }),
  /** Padded to 8 with the default key (empty slot), like the on-chain list. */
  validators: (list: PublicKey[]): AdminChange => ({ validators: { validators: [...list, ...Array(Math.max(0, 8 - list.length)).fill(PublicKey.default)] } }),
  keeper: (keeper: PublicKey): AdminChange => ({ keeper: { keeper } }),
  admin: (admin: PublicKey): AdminChange => ({ admin: { admin } }),
  maxPriceAge: (market: number, maxAge: number): AdminChange => ({ maxPriceAge: { market, maxAge } }),
};
const CHANGE_KINDS = ["delays", "validators", "keeper", "admin", "maxPriceAge"] as const;
export type AdminChangeKind = (typeof CHANGE_KINDS)[number];
export const changeKind = (c: AdminChange): AdminChangeKind => Object.keys(c)[0] as AdminChangeKind;
/** The proposal PDA key: kind, then the market index (0 for protocol-wide changes). */
export const changeKey = (c: AdminChange): number[] => {
  const kind = CHANGE_KINDS.indexOf(changeKind(c));
  const market = "maxPriceAge" in c ? c.maxPriceAge.market : 0;
  return [kind, market & 0xff, market >> 8];
};
export const proposalPda = (c: AdminChange) => pda("proposal", Uint8Array.from(changeKey(c)));
export const tokenAccount = (w: PublicKey) => getAssociatedTokenAddressSync(MINT, w, true);

const scaled = (n: number, by: number) => new BN(BigInt(Math.round(n * by)).toString());
export const usd = (n: number) => scaled(n, 1e6);
/** Position size in whole tokens. */
export const qty = (n: number) => scaled(n, 1e9);
/** Price in USD per token. */
export const px = (n: number) => scaled(n, 1e10);

// ------------------------------------------------------------------ markets

export type MarketInfo = {
  index: number; symbol: string; name: string; feedId: string;
  /** Primary Pyth price account on MAINNET, Pyth's sponsored one unless `community` is set. Only the server reads it; trading is on devnet. */
  priceFeed: string;
  /** All tracked valid Pyth-verified mainnet PriceUpdateV2 accounts (official + community shards). Server signs the freshest valid one. */
  priceFeeds?: string[];
  maxLeverage: number; maintenanceBps: number; feeBps: number; oiCap: number;
  /** Coinbase product for the history chart */
  chart: string | null;
  /** The token on MAINNET, for its name and logo */
  mint?: string;
  /** MAINNET mint used only for the logo when the asset has no native Solana mint (BTC, ETH: Portal-wrapped). */
  logoMint?: string;
  /** priceFeed is kept up to date by someone other than Pyth. The prices in it are still Pyth's, with the same checks. */
  community?: boolean;
  /** On chain, but nobody keeps a mainnet price account fresh, so no price is signed for it */
  paused?: boolean;
  /** Trades in MagicBlock Fast / Private only: its mainnet Pyth account is not kept fresh, but MagicBlock's Lazer
   *  feed inside the rollup is. No Solana · Standard trades, and a Fast session cannot exit while one is open. */
  rollupOnly?: boolean;
  /** Pyth Lazer id of the MagicBlock real-time oracle feed inside ERs (pyth_lazer_list.json), and its exponent. */
  lazerId?: number; lazerExpo?: number;
  /** Pyth price age limit in seconds (5..=60) when it differs from the program default (15). Set on chain by set_max_price_age. */
  maxPriceAge?: number;
  /** On-chain price source, fixed at creation. Default "pyth" (trustless). "signed-demo" = PRIVTEST only. */
  oracle?: OracleKind;
};
export const marketPriceFeeds = (m: MarketInfo): string[] => [...new Set([m.priceFeed, ...(m.priceFeeds ?? [])])];
export type Market = MarketInfo & { address: string };
/** Everything listed on devnet, written by scripts/add-market.ts. */
export const MARKETS: Market[] = (catalog as MarketInfo[]).map((m) => ({ ...m, address: marketPda(m.index).toBase58() }));
export const LIVE_MARKETS = MARKETS.filter((m) => !m.paused);
/** Live markets with a fresh mainnet Pyth price, the ones the server signs and Standard trades. */
export const STANDARD_MARKETS = LIVE_MARKETS.filter((m) => !m.rollupOnly);
export const ROLLUP_ONLY_MARKETS = LIVE_MARKETS.filter((m) => m.rollupOnly);
/** Markets that exist on chain but not in markets.json (the SignedDemo PRIVTEST market), registered by scripts. */
const extraMarkets = new Map<string, MarketInfo>();
export const registerMarket = (address: string, m: MarketInfo) => { extraMarkets.set(address, m); };
/** The `price_feed` account for a market address at a venue. Unknown markets get the default key (rejected on chain). */
export const priceFeedOf = (market: string, venue: Venue): PublicKey => {
  const m = byAddressAll(market);
  return m ? priceFeedFor(m, venue) : PublicKey.default;
};
const byAddress = new Map(MARKETS.map((m) => [m.address, m]));
const byAddressAll = (a: string): MarketInfo | undefined => byAddress.get(a) ?? extraMarkets.get(a);
/** Open positions in rollup-only markets among the session's rollup slots. A Fast session must not exit while
 *  one is open: back on Solana it has no fresh Pyth price, so it could be neither closed nor liquidated. */
export const rollupOnlyOpen = <P extends { address: string; market: string }>(positions: readonly P[], slots: readonly string[]): P[] =>
  positions.filter((p) => slots.includes(p.address) && byAddress.get(p.market)?.rollupOnly);
export const marketOf = (p: { market: string }): Market => {
  const m = byAddress.get(p.market);
  if (!m) throw new Error("This market is not in lib/markets.json");
  return m;
};
/** What an instruction needs to know about a position. A full `Position` works too. */
export type PositionRef = { address: string; market: string };

const readOnlyWallet = { publicKey: PublicKey.default, signTransaction: async () => { throw new Error("read only"); }, signAllTransactions: async () => { throw new Error("read only"); } };
export const getProgram = (c: Connection) =>
  new Program<Solperp>(idl as unknown as Solperp, new AnchorProvider(c, readOnlyWallet as never, { commitment: "confirmed" }));
export type PerpProgram = ReturnType<typeof getProgram>;

// ------------------------------------------------------------------ instructions

export function instructions(p: PerpProgram) {
  const m = p.methods;
  const own = (owner: PublicKey) => ({ owner, protocol: PROTOCOL, trader: traderPda(owner) });
  /** Every priced instruction carries the trustless feed for its venue (plus the Oracle/sysvar pair the SignedDemo market uses). */
  const priced = (p: PositionRef, venue: Venue = "l1") => ({
    position: new PublicKey(p.address), market: new PublicKey(p.market), oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: priceFeedOf(p.market, venue),
  });
  const trade = (owner: PublicKey, p: PositionRef, venue: Venue = "l1") => ({ owner, trader: traderPda(owner), ...priced(p, venue) });
  /** Margin instructions run on both layers: the Pyth account plus the market's Lazer account, and the program picks. */
  const margin = (owner: PublicKey, p: PositionRef) => {
    const lazerId = byAddressAll(p.market)?.lazerId;
    return { ...trade(owner, p), lazerFeed: lazerId ? lazerFeedAccount(lazerId) : PublicKey.default };
  };
  const funds = (owner: PublicKey) => ({ ...own(owner), authority: AUTHORITY, vault: VAULT, userToken: tokenAccount(owner) });
  const guarded = (caller: PublicKey, wallet: PublicKey) => ({ caller, trader: traderPda(wallet) });
  const meta = (p: PositionRef) => ({ pubkey: new PublicKey(p.address), isSigner: false, isWritable: true });

  return {
    initProtocol: (admin: PublicKey, transferDelay: number, backupDelay: number) =>
      m.initProtocol(new BN(transferDelay), new BN(backupDelay)).accounts({ admin }).instruction(),
    addMarket: (admin: PublicKey, i: MarketInfo) =>
      m.addMarket(i.index, {
        symbol: [...Buffer.from(i.symbol.padEnd(12, "\0"))], feedId: [...Buffer.from(i.feedId, "hex")],
        maxLeverage: i.maxLeverage, maintenanceBps: i.maintenanceBps, feeBps: i.feeBps, oiCap: usd(i.oiCap),
      }, i.oracle === "signed-demo" ? 1 : 0).accountsPartial({ admin, protocol: PROTOCOL, market: marketPda(i.index), authority: AUTHORITY, mint: MINT, vault: VAULT }).instruction(),
    /** Once per market: its MagicBlock Lazer feed (ER prices). */
    setLazerFeed: (admin: PublicKey, i: MarketInfo) =>
      m.setLazerFeed(i.lazerId!, i.lazerExpo ?? -8).accountsPartial({ admin, protocol: PROTOCOL, market: marketPda(i.index) }).instruction(),
    /** Admin: the market's Pyth price age limit, seconds (5..=60). */
    setMaxPriceAge: (admin: PublicKey, i: MarketInfo, seconds: number) =>
      m.setMaxPriceAge(seconds).accountsPartial({ admin, protocol: PROTOCOL, market: marketPda(i.index) }).instruction(),
    /** Simulate to test a feed: return data = price u64 LE ‖ conf u64 LE (10 decimals). venue 0 Solana, 1 ER, 2 either. */
    quotePrice: (market: string, venue: Venue) =>
      m.quotePrice(venue === "l1" ? 0 : venue === "er" ? 1 : 2).accountsPartial({ market: new PublicKey(market), oracle: ORACLE, instructions: SYSVAR_INSTRUCTIONS_PUBKEY, priceFeed: priceFeedOf(market, venue) }).instruction(),
    setDelays: (admin: PublicKey, transferDelay: number, backupDelay: number) =>
      m.setDelays(new BN(transferDelay), new BN(backupDelay)).accountsPartial({ admin, protocol: PROTOCOL }).instruction(),
    /** Admin: publishes a timelocked change. Anyone may apply it ADMIN_DELAY later. */
    proposeChange: (admin: PublicKey, change: AdminChange) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Anchor's generated enum type is a union of optional keys
      m.proposeChange(change as any).accountsPartial({ admin, protocol: PROTOCOL, proposal: proposalPda(change) }).instruction(),
    cancelChange: (admin: PublicKey, change: AdminChange) =>
      m.cancelChange(changeKey(change)).accountsPartial({ admin, protocol: PROTOCOL, proposal: proposalPda(change) }).instruction(),
    /** Anyone, after the delay. `admin` is the current admin (refunded the rent); an admin handover is signed by the new admin. */
    applyChange: (admin: PublicKey, change: AdminChange) => {
      const k = changeKind(change);
      return m.applyChange(changeKey(change)).accountsPartial({
        protocol: PROTOCOL, proposal: proposalPda(change), admin,
        validatorAllowlist: k === "validators" ? VALIDATORS : null,
        privacyConfig: k === "keeper" ? PRIVACY_CONFIG_PDA : null,
        market: "maxPriceAge" in change ? marketPda(change.maxPriceAge.market) : null,
        newAdmin: "admin" in change ? change.admin.admin : null,
      }).instruction();
    },
    setOracle: (admin: PublicKey, signer: PublicKey, maxPriceAge: number) =>
      m.setOracle(signer, new BN(maxPriceAge)).accountsPartial({ admin, protocol: PROTOCOL, oracle: ORACLE }).instruction(),
    initTrader: (payer: PublicKey, wallet: PublicKey) => m.initTrader().accounts({ payer, wallet }).instruction(),

    createTokenAccount: (w: PublicKey): TransactionInstruction =>
      createAssociatedTokenAccountIdempotentInstruction(w, tokenAccount(w), w, MINT),
    faucet: (owner: PublicKey) => m.faucet().accountsPartial({ ...own(owner), authority: AUTHORITY, mint: MINT, userToken: tokenAccount(owner) }).instruction(),
    deposit: (owner: PublicKey, amount: BN) => m.deposit(amount).accountsPartial(funds(owner)).instruction(),
    requestWithdraw: (owner: PublicKey, amount: BN) => m.requestWithdraw(amount).accountsPartial(own(owner)).instruction(),
    cancelWithdraw: (caller: PublicKey, wallet: PublicKey) => m.cancelWithdraw().accountsPartial(guarded(caller, wallet)).instruction(),
    withdraw: (owner: PublicKey, amount: BN) => m.withdraw(amount).accountsPartial(funds(owner)).instruction(),

    open: (owner: PublicKey, market: Market, a: { id: BN; long: boolean; size: BN; margin: BN; limit?: BN }) =>
      m.openPosition(a.id, a.long, a.size, a.margin, a.limit ?? new BN(0)).accountsPartial(trade(owner, { address: positionPda(owner, a.id).toBase58(), market: market.address })).instruction(),
    close: (owner: PublicKey, position: PositionRef) => m.closePosition().accountsPartial(trade(owner, position)).instruction(),
    /** Partial close of `size` (9 decimals, less than the whole position). */
    reduce: (owner: PublicKey, position: PositionRef, size: BN) => m.reducePosition(size).accountsPartial(trade(owner, position)).instruction(),
    /** Same instruction on Solana and in an ER. */
    addMargin: (owner: PublicKey, position: PositionRef, amount: BN) => m.addMargin(amount).accountsPartial(margin(owner, position)).instruction(),
    /** Same instruction on Solana and in an ER: the program uses a fresh Lazer price if one exists, else Pyth. */
    removeMargin: (owner: PublicKey, position: PositionRef, amount: BN) => m.removeMargin(amount).accountsPartial(margin(owner, position)).instruction(),

    approveAgent: (owner: PublicKey, delegate: PublicKey, expiresAt: number, maxMargin: BN = new BN(0)) =>
      m.approveAgent(delegate, new BN(expiresAt), maxMargin).accountsPartial({ owner, agentSession: agentSessionPda(owner) }).instruction(),
    revokeAgent: (owner: PublicKey) =>
      m.revokeAgent().accountsPartial({ owner, agentSession: agentSessionPda(owner) }).instruction(),
    agentOpen: (delegate: PublicKey, owner: PublicKey, market: Market, a: { id: BN; long: boolean; size: BN; margin: BN; limit?: BN }) =>
      m.agentOpenPosition(a.id, a.long, a.size, a.margin, a.limit ?? new BN(0)).accountsPartial({
        delegate, agentSession: agentSessionPda(owner), ...trade(owner, { address: positionPda(owner, a.id).toBase58(), market: market.address }),
      }).instruction(),
    agentClose: (delegate: PublicKey, owner: PublicKey, position: PositionRef) =>
      m.agentClosePosition().accountsPartial({ delegate, agentSession: agentSessionPda(owner), ...trade(owner, position) }).instruction(),
    agentReduce: (delegate: PublicKey, owner: PublicKey, position: PositionRef, size: BN) =>
      m.agentReducePosition(size).accountsPartial({ delegate, agentSession: agentSessionPda(owner), ...trade(owner, position) }).instruction(),
    agentAddMargin: (delegate: PublicKey, owner: PublicKey, position: PositionRef, amount: BN) =>
      m.agentAddMargin(amount).accountsPartial({ delegate, agentSession: agentSessionPda(owner), ...margin(owner, position) }).instruction(),
    agentRemoveMargin: (delegate: PublicKey, owner: PublicKey, position: PositionRef, amount: BN) =>
      m.agentRemoveMargin(amount).accountsPartial({ delegate, agentSession: agentSessionPda(owner), ...margin(owner, position) }).instruction(),
    liquidate: (liquidator: PublicKey, position: PositionRef, owner: PublicKey) =>
      m.liquidate().accountsPartial({ liquidator, liquidatorTrader: traderPda(liquidator), ...trade(owner, position) }).instruction(),

    /** Pass venue "er" when the position is delegated to an ER: the market's Lazer feed prices the health check there. */
    proposeTransfer: (owner: PublicKey, position: PositionRef, to: PublicKey, venue: Venue = "l1") =>
      m.proposeTransfer(to).accountsPartial({ ...trade(owner, position, venue), protocol: PROTOCOL }).instruction(),
    acceptTransfer: (receiver: PublicKey, position: PositionRef, venue: Venue = "l1") =>
      m.acceptTransfer().accountsPartial({ receiver, trader: traderPda(receiver), ...priced(position, venue) }).instruction(),
    cancelTransfer: (caller: PublicKey, position: PositionRef, owner: PublicKey) =>
      m.cancelTransfer().accountsPartial({ ...guarded(caller, owner), position: new PublicKey(position.address) }).instruction(),

    /** `null` removes the backup (also timelocked). */
    setBackup: (owner: PublicKey, backup: PublicKey | null) => m.setBackup(backup ?? PublicKey.default).accountsPartial(own(owner)).instruction(),
    finalizeBackup: (owner: PublicKey) => m.finalizeBackup().accountsPartial(own(owner)).instruction(),
    cancelBackupChange: (caller: PublicKey, wallet: PublicKey) => m.cancelBackupChange().accountsPartial(guarded(caller, wallet)).instruction(),
    rescue: (caller: PublicKey, wallet: PublicKey, backup: PublicKey, positions: PositionRef[], withCollateral: boolean) =>
      m.rescueToBackup(withCollateral)
        .accountsPartial({ ...guarded(caller, wallet), backupTrader: traderPda(backup) })
        .remainingAccounts(positions.map(meta)).instruction(),

    // ---- MagicBlock Ephemeral Rollups
    initErLedger: (owner: PublicKey) =>
      m.initErLedger().accountsPartial({ owner, erLedger: erLedgerPda(owner) }).instruction(),
    initPositionSlot: (owner: PublicKey, id: BN) =>
      m.initPositionSlot(id).accountsPartial({ owner, position: positionPda(owner, id) }).instruction(),
    /** kind: 0 = Trader, 1 = ErLedger, 2 = Position(id) */
    delegateAccount: (owner: PublicKey, kind: 0 | 1 | 2, pdaKey: PublicKey, validator: PublicKey | null, id: BN = new BN(0)) =>
      m.delegateAccount(kind, id, validator).accountsPartial({ owner, validatorAllowlist: VALIDATORS, pda: pdaKey }).instruction(),
    /** Admin: replaces the list of ER validators accounts may be delegated to (at most 8). */
    setValidators: (admin: PublicKey, validators: PublicKey[]) =>
      m.setValidators(validators).accountsPartial({ admin, protocol: PROTOCOL, validatorAllowlist: VALIDATORS }).instruction(),
    erOpen: (signer: PublicKey, owner: PublicKey, market: Market, a: { id: BN; long: boolean; size: BN; margin: BN; limit?: BN }, useAgent = false) =>
      m.erOpenPosition(a.id, a.long, a.size, a.margin, a.limit ?? new BN(0)).accountsPartial({
        signer, agentSession: useAgent ? agentSessionPda(owner) : null,
        erLedger: erLedgerPda(owner), ...trade(owner, { address: positionPda(owner, a.id).toBase58(), market: market.address }, "er"),
      }).instruction(),
    erClose: (signer: PublicKey, owner: PublicKey, position: PositionRef, useAgent = false) =>
      m.erClosePosition().accountsPartial({
        signer, agentSession: useAgent ? agentSessionPda(owner) : null,
        erLedger: erLedgerPda(owner), ...trade(owner, position, "er"),
      }).instruction(),
    erReduce: (signer: PublicKey, owner: PublicKey, position: PositionRef, size: BN, useAgent = false) =>
      m.erReducePosition(size).accountsPartial({
        signer, agentSession: useAgent ? agentSessionPda(owner) : null,
        erLedger: erLedgerPda(owner), ...trade(owner, position, "er"),
      }).instruction(),
    commitEr: (caller: PublicKey, wallet: PublicKey, positions: PositionRef[], undelegate: boolean, useAgent = false) =>
      m.commitEr(undelegate).accountsPartial({
        caller, agentSession: useAgent ? agentSessionPda(wallet) : null,
        trader: traderPda(wallet), erLedger: erLedgerPda(wallet),
      }).remainingAccounts(positions.map(meta)).instruction(),
    undelegatePosition: (caller: PublicKey, position: PositionRef) =>
      m.undelegatePosition().accountsPartial({ caller, position: new PublicKey(position.address) }).instruction(),
    rescueInEr: (caller: PublicKey, wallet: PublicKey, positions: PositionRef[], withCollateral: boolean) =>
      m.rescueInEr(withCollateral).accountsPartial({
        ...guarded(caller, wallet), erLedger: erLedgerPda(wallet),
      }).remainingAccounts(positions.map(meta)).instruction(),
    claimErRescue: (victim: PublicKey, backup: PublicKey) =>
      m.claimErRescue().accountsPartial({ erLedger: erLedgerPda(victim), backupTrader: traderPda(backup) }).instruction(),
    /** L1, before the ErLedger is delegated: moves `long` / `short` (mUSDC notional, 6 decimals) of the market's
     *  OI cap and pool into this wallet's ER session. ER opens on that market are bounded by it. */
    reserveEr: (owner: PublicKey, market: string, long: BN, short: BN) =>
      m.reserveErCapacity(long, short).accountsPartial({ owner, trader: traderPda(owner), erLedger: erLedgerPda(owner), market: new PublicKey(market) }).instruction(),
    settleErMarket: (owner: PublicKey, market: string) =>
      m.settleErMarket().accountsPartial({ erLedger: erLedgerPda(owner), market: new PublicKey(market) }).instruction(),
  };
}

// ------------------------------------------------------------------ reads (plain JSON, numbers in tokens / USD)

const orNull = (k: PublicKey) => (k.equals(PublicKey.default) ? null : k.toBase58());

export type Trader = {
  wallet: string; backup: string | null; pendingBackup: string | null; backupReadyAt: number;
  collateral: number; withdrawAmount: number; withdrawReadyAt: number; lastFaucet: number;
};
export type AgentSession = {
  owner: string; delegate: string; expiresAt: number; maxMargin: number;
};
export type ErLedgerDelta = {
  market: string; poolDelta: number; oiLongDelta: number; oiShortDelta: number;
  /** ER capacity reserved on Solana for this session (USD). */
  reservedLong: number; reservedShort: number; reservedPool: number;
};
export type ErLedger = {
  owner: string; pendingRescueCollateral: number; pendingRescueTo: string | null;
  deltas: ErLedgerDelta[];
};
export type Position = {
  address: string; market: string; owner: string; pendingOwner: string | null; transferReadyAt: number;
  long: boolean; size: number; entry: number; margin: number; openedAt: number;
};

type RawTrader = Awaited<ReturnType<PerpProgram["account"]["trader"]["fetch"]>>;
type RawPosition = Awaited<ReturnType<PerpProgram["account"]["position"]["fetch"]>>;
type RawAgentSession = Awaited<ReturnType<PerpProgram["account"]["agentSession"]["fetch"]>>;
type RawErLedger = Awaited<ReturnType<PerpProgram["account"]["erLedger"]["fetch"]>>;

const toTrader = (t: RawTrader): Trader => ({
  wallet: t.wallet.toBase58(), backup: orNull(t.backup), pendingBackup: orNull(t.pendingBackup), backupReadyAt: t.backupReadyAt.toNumber(),
  collateral: t.collateral.toNumber() / 1e6, withdrawAmount: t.withdrawAmount.toNumber() / 1e6,
  withdrawReadyAt: t.withdrawReadyAt.toNumber(), lastFaucet: t.lastFaucet.toNumber(),
});
const toAgentSession = (s: RawAgentSession): AgentSession => ({
  owner: s.owner.toBase58(), delegate: s.delegate.toBase58(), expiresAt: s.expiresAt.toNumber(), maxMargin: s.maxMargin.toNumber() / 1e6,
});
const toErLedger = (l: RawErLedger): ErLedger => ({
  owner: l.owner.toBase58(),
  pendingRescueCollateral: l.pendingRescueCollateral.toNumber() / 1e6,
  pendingRescueTo: orNull(l.pendingRescueTo),
  deltas: l.deltas
    .filter((d) => !d.market.equals(PublicKey.default) && [d.poolDelta, d.oiLongDelta, d.oiShortDelta, d.reservedLong, d.reservedShort, d.reservedPool].some((v) => !v.isZero()))
    .map((d) => ({
      market: d.market.toBase58(), poolDelta: d.poolDelta.toNumber() / 1e6, oiLongDelta: d.oiLongDelta.toNumber() / 1e6, oiShortDelta: d.oiShortDelta.toNumber() / 1e6,
      reservedLong: d.reservedLong.toNumber() / 1e6, reservedShort: d.reservedShort.toNumber() / 1e6, reservedPool: d.reservedPool.toNumber() / 1e6,
    })),
});
const toPosition = (address: PublicKey, p: RawPosition): Position => ({
  address: address.toBase58(), market: p.market.toBase58(), owner: p.owner.toBase58(), pendingOwner: orNull(p.pendingOwner), transferReadyAt: p.transferReadyAt.toNumber(),
  long: p.isLong, size: Number(p.size) / 1e9, entry: Number(p.entryPrice) / 1e10, margin: p.margin.toNumber() / 1e6, openedAt: p.openedAt.toNumber(),
});

export async function fetchTrader(p: PerpProgram, wallet: PublicKey): Promise<Trader | null> {
  const t = await p.account.trader.fetchNullable(traderPda(wallet));
  return t && toTrader(t);
}
export async function fetchAgentSession(p: PerpProgram, wallet: PublicKey): Promise<AgentSession | null> {
  const s = await p.account.agentSession.fetchNullable(agentSessionPda(wallet));
  return s && toAgentSession(s);
}
/** The most ER capacity (per side, 6-decimal BN) this wallet can reserve on `market` right now: what is left
 *  under the OI cap on both sides, the pool that Solana positions do not need, and collateral x max leverage.
 *  Mirrors `reserve_er_capacity`'s checks, so reserving this amount succeeds unless the market moves first. */
export async function erReservable(p: PerpProgram, market: string, collateral: BN): Promise<BN> {
  const m = await p.account.market.fetch(new PublicKey(market));
  const cap = m.params.oiCap;
  const solanaOi = BN.max(BN.max(m.oiLong.sub(m.erLong), new BN(0)), BN.max(m.oiShort.sub(m.erShort), new BN(0)));
  const limits = [cap.sub(m.oiLong), cap.sub(m.oiShort), m.pool.sub(solanaOi), collateral.muln(m.params.maxLeverage)];
  return BN.max(limits.reduce((a, b) => BN.min(a, b)), new BN(0));
}
/** Pending timelocked admin changes, soonest first. */
export async function fetchAdminChanges(p: PerpProgram): Promise<{ change: AdminChange; readyAt: number }[]> {
  const all = await p.account.proposal.all();
  return all.map((a) => ({ change: a.account.change as AdminChange, readyAt: a.account.readyAt.toNumber() })).sort((a, b) => a.readyAt - b.readyAt);
}
/** One line, in plain words. */
export function describeAdminChange(c: AdminChange): string {
  if ("delays" in c) return `Shorter safety timelocks: transfers ${c.delays.transferDelay} s, backup changes ${c.delays.backupDelay} s`;
  if ("validators" in c) return `New rollup validator list: ${c.validators.validators.filter((v) => !v.equals(PublicKey.default)).map((v) => v.toBase58()).join(", ")}`;
  if ("keeper" in c) return `New privacy keeper (can see new private positions): ${c.keeper.keeper.toBase58()}`;
  if ("admin" in c) return `New admin: ${c.admin.admin.toBase58()}`;
  return `${MARKETS.find((m) => m.index === c.maxPriceAge.market)?.symbol ?? `Market ${c.maxPriceAge.market}`} accepts Pyth prices up to ${c.maxPriceAge.maxAge} s old`;
}
export async function fetchErLedger(p: PerpProgram, wallet: PublicKey): Promise<ErLedger | null> {
  const l = await p.account.erLedger.fetchNullable(erLedgerPda(wallet));
  return l && toErLedger(l);
}
/** Traders that registered `backup` as their backup wallet. */
export async function fetchProtected(p: PerpProgram, backup: PublicKey): Promise<Trader[]> {
  const all = await p.account.trader.all([{ memcmp: { offset: 40, bytes: backup.toBase58() } }]);
  return all.map((a) => toTrader(a.account));
}
export async function fetchPositions(p: PerpProgram, by: { owner: PublicKey } | { incomingTo: PublicKey }): Promise<Position[]> {
  const [offset, key] = "owner" in by ? [8, by.owner] : [40, by.incomingTo];
  const all = await p.account.position.all([{ memcmp: { offset, bytes: key.toBase58() } }]);
  return all.map((a) => toPosition(a.publicKey, a.account)).filter((p) => byAddress.has(p.market)).sort((a, b) => b.openedAt - a.openedAt);
}

export type PythPrice = { price: number; conf: number; publishedAt: number };
export type Prices = Record<string, PythPrice | undefined>;
/** Latest mainnet Pyth price of every live market, by market address. The same numbers trades are signed with. */
export async function fetchPrices(base = ""): Promise<Prices> {
  const all = await fetchSigned(base);
  return Object.fromEntries(all.map((p) => [p.market, { price: Number(p.price) * 10 ** p.expo, conf: Number(p.conf) * 10 ** p.expo, publishedAt: localTime(p) }]));
}
/** Rollup price of every Fast/Private-only market, read from MagicBlock's Lazer feed on `er` with the program's
 *  checks. A market whose feed fails the checks is left out (shown as no price). */
export async function fetchRollupPrices(er: Connection, markets: readonly Market[] = ROLLUP_ONLY_MARKETS): Promise<Prices> {
  const now = Date.now() / 1000;
  const all = await Promise.all(markets.map((m) => feedStatus(er, m, "er").catch(() => null)));
  return Object.fromEntries(markets.flatMap((m, i) => {
    const s = all[i];
    return s?.ok ? [[m.address, { price: s.price, conf: s.conf, publishedAt: now - s.age }]] : [];
  }));
}

export const pnl = (p: Position, price: number) => (price - p.entry) * p.size * (p.long ? 1 : -1);
/** programs/solperp/src/lib.rs BORROW_PER_HOUR / 1e8: share of entry notional an open position pays its pool per hour. */
export const BORROW_PER_HOUR = 0.000_01;
/** programs/solperp/src/lib.rs BORROW_START: positions opened earlier pay from here. */
export const BORROW_START = 1_796_688_000;
/** Borrow fee owed at `now` (unix seconds). Positions without `openedAt` (not yet opened) owe nothing. */
export function borrowFee(p: Pick<Position, "entry" | "size"> & { openedAt?: number }, now = Date.now() / 1000) {
  if (!p.openedAt) return 0;
  return (p.entry * p.size * BORROW_PER_HOUR * Math.max(0, now - Math.max(p.openedAt, BORROW_START))) / 3600;
}
/** The price at which the position can be liquidated now, counting the borrow fee owed so far. */
export function liquidationPrice(p: Pick<Position, "market" | "long" | "entry" | "size" | "margin"> & { openedAt?: number }, now = Date.now() / 1000) {
  const perUnit = (p.margin - borrowFee(p, now)) / p.size, maintenance = marketOf(p).maintenanceBps / 10_000;
  return Math.max(0, p.long ? (p.entry - perUnit) / (1 - maintenance) : (p.entry + perUnit) / (1 + maintenance));
}
