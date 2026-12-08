"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import BN from "bn.js";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type Connection, type TransactionInstruction, type VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { clearAgentKey, createAgentKey, loadAgentKey } from "@/lib/agent";
import { buildMessage, type Action } from "@/lib/auth-message";
import { batchErCommitSlots, DELEGATION_PROGRAM_ID, dropClosedSlots, hideRecentlyClosed, isAlreadyClosed, sendErTransaction, ER_COMMIT_MAX_REMAINING, ER_SLOT_IDS, ER_VALIDATOR, getErConnection, keepErSocketWarm, waitForOwner } from "@/lib/er";
import * as perp from "@/lib/perp";
import { getCachedPriorityFee, prefetchPriorityFee, priorityFee } from "@/lib/fees";
import { abortProbes, probeSignal } from "@/lib/probe-abort";
import { DEFAULT_MAX_AGE, fetchSigned, localTime, type SignedPrice } from "@/lib/oracle";
import { feedStatus, maxAgeOf, waitFreshFeed } from "@/lib/price-feeds";
import { buildPostedPriceTxs, consumerTxIndex, fetchPythUpdates } from "@/lib/pyth-post";
import type { AgentSession, ErLedger, Market, Position, Prices, Trader } from "@/lib/perp";
import { teeConnection } from "@/lib/private-er";
import { erOpenPrivate, PRIVATE_SLOT_COUNT, privacyInstructions, privateSlots } from "@/lib/privacy/program";
import { getSlotSecret } from "@/lib/privacy/secret";
import { delegationVenue, type Venue } from "@/lib/privacy/venue";
import { loadManualViewers, viewersFor, type Visibility } from "@/lib/privacy/viewers";
import { usePrivate } from "./privacy/use-private";

export type Protected = Trader & { positions: Position[]; erDelegated?: boolean; erSlotAddresses?: string[]; pendingErRescue?: number; erVenue?: Venue | null };
export type PendingPosition = Position & { status: "pending" | "confirmed" | "failed"; error?: string };
export type SendOpts = { optimistic?: Position; closing?: string };
type Chain = {
  trader: Trader | null; agentSession: AgentSession | null; agentSol: number;
  erDelegated: boolean; erLedger: ErLedger | null; erFreeSlots: number[]; erSlotAddresses: string[];
  /** Which rollup the session runs on (private = MagicBlock TEE). `erFreeAddresses` = empty slots to open into. */
  erVenue: Venue | null; erFreeAddresses: string[];
  /** A private session whose setup stopped halfway (a step failed or was rejected): fewer claimed slots than it
   *  should have. The ticket offers to finish it; every setup step skips what is already done. */
  privateSetupIncomplete: boolean;
  balance: number; positions: Position[]; incoming: Position[]; guarded: Protected[];
  transferDelay: number; backupDelay: number; maxPriceAge: number; deployed: boolean;
};
export type Notification = { id: number; kind: string; actor: string; payload: { sig?: string; symbol?: string | null } | null; read: boolean; created_at: string };
export type Thread = { peer: string; body: string; sender: string; created_at: string };
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: string };
type Inbox = { notifications: Notification[]; threads: Thread[]; me: Profile | null };
/** Fired by Providers when a wallet fails to connect; shown as an error toast. */
export const WALLET_ERROR_EVENT = "stalkit:wallet-error";

type Toast = { text: string; kind: "ok" | "error" | "busy"; sig?: string; er?: boolean };

const empty: Chain = {
  trader: null, agentSession: null, agentSol: 0,
  erDelegated: false, erLedger: null, erFreeSlots: [], erSlotAddresses: [], erVenue: null, erFreeAddresses: [], privateSetupIncomplete: false,
  balance: 0, positions: [], incoming: [], guarded: [],
  transferDelay: 600, backupDelay: 600, maxPriceAge: DEFAULT_MAX_AGE, deployed: true,
};
const AGENT_FUND_SOL = 0.02;
const AGENT_MIN_SOL = 0.01;

function useAppState() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signAllTransactions, signMessage } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const program = useMemo(() => perp.getProgram(connection), [connection]);
  const ix = useMemo(() => perp.instructions(program), [program]);

  const [market, setMarket] = useState<Market>(perp.MARKETS[0]);
  const [prices, setPrices] = useState<Prices>({});
  const [pendingPositions, setPendingPositions] = useState<PendingPosition[]>([]);
  const [closingIds, setClosingIds] = useState<Set<string>>(() => new Set());
  const [chain, setChain] = useState<Chain>(empty);
  const [fastMode, setFastMode] = useState(true);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [agentKey, setAgentKey] = useState<Keypair | null>(null);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  // The sign-in token belongs to one wallet. Keyed by it, so after a disconnect or wallet switch the old token is
  // never used, not even for the one render before the effect below runs (that let the old inbox come back).
  const [auth, setAuth] = useState<{ me: string; token: string } | null>(null);
  const session = auth && auth.me === me ? auth.token : null;
  const [toast, setToast] = useState<Toast | null>(null);
  useEffect(() => {
    const show = (e: Event) => setToast({ text: (e as CustomEvent<string>).detail, kind: "error" });
    window.addEventListener(WALLET_ERROR_EVENT, show);
    return () => window.removeEventListener(WALLET_ERROR_EVENT, show);
  }, []);
  const current = useRef(me);
  current.current = me;
  const signedPricesRef = useRef<Map<string, SignedPrice>>(new Map());
  const blockhashRef = useRef<{ blockhash: string; lastValidBlockHeight: number; at: number } | null>(null);
  // Rollup blockhashes, one per connection (Fast ER, the TEE, the agent's TEE token), kept warm so a trade never waits for one.
  const erBlockhashes = useRef(new WeakMap<Connection, { blockhash: string; lastValidBlockHeight: number; at: number }>());
  const warmErConns = useRef(new Set<Connection>());
  // Signatures already sent to a rollup. Closing the same slot twice inside one blockhash builds a byte-identical
  // transaction (same signature): the rollup drops it and the old confirmation would be read as this one.
  const sentErSigs = useRef(new Set<string>());
  // Positions closed in this tab, by address and open time, hidden for a minute even if a read still returns them.
  const recentlyClosed = useRef(new Map<string, { openedAt: number; until: number }>());
  // ---- private mode (MagicBlock TEE): the ER connection follows where the session is delegated
  const priv = usePrivate(publicKey, signMessage, agentKey);
  const agentReady = !!(chain.agentSession && agentKey && chain.agentSession.delegate === agentKey.publicKey.toBase58());
  const privTokenRef = useRef(priv.token);
  privTokenRef.current = priv.token;
  const px = useMemo(() => privacyInstructions(program), [program]);
  const erConn = useMemo(() => (chain.erVenue === "private" && priv.teeConn ? priv.teeConn : getErConnection()), [chain.erVenue, priv.teeConn]);
  // refresh() must not depend on erConn: it decides the venue, and erConn follows the venue (that would loop).
  const asiaConn = useMemo(() => getErConnection(), []);
  const asiaProgram = useMemo(() => perp.getProgram(asiaConn), [asiaConn]);

  // ---- prefetch signed prices every 2s so pressing Trade needs no extra price round trip
  // ---- background probes stop with the page: abort in-flight polling on pagehide. Not on unmount: the provider
  // remounts once on load (wallet adapter), and aborting there would only cancel requests the remount re-issues.
  useEffect(() => {
    window.addEventListener("pagehide", abortProbes);
    return () => window.removeEventListener("pagehide", abortProbes);
  }, []);

  useEffect(() => {
    const tick = () => document.hidden ? undefined : fetchSigned("", undefined, probeSignal()).then((all) => {
      const signed = new Map<string, SignedPrice>();
      const map: Prices = {};
      for (const s of all) {
        signed.set(s.market, s);
        map[s.market] = { price: Number(s.price) * 10 ** s.expo, conf: Number(s.conf) * 10 ** s.expo, publishedAt: localTime(s) };
      }
      signedPricesRef.current = signed;
      // Keep the rollup-only prices the other poll wrote; the server signs Standard markets only.
      setPrices((prev) => {
        for (const m of perp.ROLLUP_ONLY_MARKETS) if (prev[m.address]) map[m.address] = prev[m.address];
        return map;
      });
    }).catch(() => {});
    // Fast/Private-only markets (no fresh Solana Pyth account): their price is MagicBlock's Lazer feed in the rollup.
    const rollupTick = () => document.hidden || perp.ROLLUP_ONLY_MARKETS.length === 0 ? undefined : perp.fetchRollupPrices(asiaConn)
      .then((rollup) => setPrices((prev) => ({ ...prev, ...rollup }))).catch(() => {});
    tick();
    rollupTick();
    const t = setInterval(tick, 2000), r = setInterval(rollupTick, 3000);
    return () => { clearInterval(t); clearInterval(r); };
  }, [asiaConn]);

  // ---- prefetch priority fee (20s) and recent blockhash (15s) in the background
  useEffect(() => {
    prefetchPriorityFee("", probeSignal()).catch(() => {});
    const t = setInterval(() => { if (!document.hidden) prefetchPriorityFee("", probeSignal()).catch(() => {}); }, 20_000);
    return () => clearInterval(t);
  }, []);

  const fetchBlockhash = useCallback(async (force = false) => {
    if (!force && blockhashRef.current && Date.now() - blockhashRef.current.at < 25_000) return blockhashRef.current;
    const latest = await connection.getLatestBlockhash("confirmed");
    blockhashRef.current = { ...latest, at: Date.now() };
    return blockhashRef.current;
  }, [connection]);

  const fetchErBlockhash = useCallback(async (conn: Connection, force = false) => {
    const warm = warmErConns.current;
    warm.delete(conn);
    warm.add(conn);
    if (warm.size > 3) warm.delete(warm.values().next().value!);
    const hit = erBlockhashes.current.get(conn);
    if (!force && hit && Date.now() - hit.at < 15_000) return hit;
    const latest = { ...(await conn.getLatestBlockhash("confirmed")), at: Date.now() };
    erBlockhashes.current.set(conn, latest);
    return latest;
  }, []);

  useEffect(() => {
    fetchBlockhash(true).catch(() => {});
    fetchErBlockhash(erConn, true).catch(() => {});
    const t = setInterval(() => {
      if (!document.hidden) fetchBlockhash(true).catch(() => {});
    }, 12_000);
    // Rollups close an idle HTTP connection after ~5 s, and reopening it adds ~2 round trips to the next trade
    // (TEE: ~315 ms instead of ~107 ms). A blockhash every 4 s keeps the connection open and the blockhash fresh.
    const er = setInterval(() => {
      if (document.hidden) return;
      // A copy: fetchErBlockhash re-adds each connection to the set, which would keep a live iteration going forever.
      for (const c of [...warmErConns.current]) fetchErBlockhash(c, true).catch(() => {});
    }, 4_000);
    return () => { clearInterval(t); clearInterval(er); };
  }, [fetchBlockhash, fetchErBlockhash, erConn]);

  // Keep the rollup websockets open, so the confirmation subscription made before each send is ready at once.
  useEffect(() => keepErSocketWarm(erConn), [erConn]);
  // In Private mode the session key trades through its own TEE connection (its own token): keep that one open too.
  const agentTee = useMemo(() => (chain.erVenue === "private" && agentKey ? priv.teeConnFor(agentKey.publicKey) : null), [chain.erVenue, agentKey, priv.teeConnFor]);
  useEffect(() => {
    if (agentTee && agentTee !== erConn) fetchErBlockhash(agentTee, true).catch(() => {});
  }, [agentTee, erConn, fetchErBlockhash]);

  const refresh = useCallback(async () => {
    try {
      const [protocol, oracle] = await Promise.all([program.account.protocol.fetchNullable(perp.PROTOCOL), program.account.oracle.fetchNullable(perp.ORACLE)]);
      const delays = { transferDelay: protocol?.transferDelay.toNumber() ?? 600, backupDelay: protocol?.backupDelay.toNumber() ?? 600, maxPriceAge: oracle?.maxPriceAge.toNumber() ?? DEFAULT_MAX_AGE, deployed: !!protocol };
      if (!me || !protocol) return setChain({ ...empty, ...delays });
      const key = new PublicKey(me);
      const tPda = perp.traderPda(key);
      const slotKeys = ER_SLOT_IDS.map((id) => perp.positionPda(key, new BN(id)));
      const [traderInfo, slotInfos, agentSession, l1Positions, l1Incoming, traders, balance] = await Promise.all([
        connection.getAccountInfo(tPda, "confirmed").catch(() => null),
        connection.getMultipleAccountsInfo(slotKeys, "confirmed").catch(() => slotKeys.map(() => null)),
        perp.fetchAgentSession(program, key),
        perp.fetchPositions(program, { owner: key }),
        perp.fetchPositions(program, { incomingTo: key }),
        perp.fetchProtected(program, key),
        connection.getTokenAccountBalance(perp.tokenAccount(key)).then((b) => b.value.uiAmount ?? 0, () => 0),
      ]);
      const erDelegated = !!traderInfo && traderInfo.owner.equals(DELEGATION_PROGRAM_ID);
      let erSlotAddresses = slotKeys.filter((_, i) => slotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)).map((k) => k.toBase58());
      const erVenue = erDelegated ? await delegationVenue(connection, tPda) : null;
      // Private sessions can only be read through the owner's TEE token; without one we show the Solana snapshot.
      const tee = erVenue === "private" && privTokenRef.current ? perp.getProgram(teeConnection(privTokenRef.current)) : null;
      const readProg = erVenue === "private" ? tee ?? program : erDelegated ? asiaProgram : program;
      const [trader, erLedger, erPositions, erIncoming] = await Promise.all([
        perp.fetchTrader(readProg, key).catch(() => perp.fetchTrader(program, key)),
        perp.fetchErLedger(readProg, key).catch(() => perp.fetchErLedger(program, key)),
        erDelegated && readProg !== program ? perp.fetchPositions(readProg, { owner: key }).catch(() => []) : Promise.resolve([]),
        perp.fetchPositions(asiaProgram, { incomingTo: key }).catch(() => []),
      ]);
      // Determine which delegated ER slots are empty and owned by `me`
      const erFreeSlots: number[] = [];
      if (erDelegated && erSlotAddresses.length > 0) {
        const erSlotInfos = await asiaConn.getMultipleAccountsInfo(slotKeys, "confirmed").catch(() => slotKeys.map(() => null));
        for (let i = 0; i < ER_SLOT_IDS.length; i++) {
          if (!slotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)) continue;
          const info = erSlotInfos[i];
          if (!info) continue;
          try {
            const dec = asiaProgram.coder.accounts.decode("position", info.data);
            if (dec.size.eqn(0) && (dec.owner.equals(key) || dec.owner.equals(PublicKey.default))) {
              erFreeSlots.push(ER_SLOT_IDS[i]);
            }
          } catch { /* ignore */ }
        }
      }
      let erFreeAddresses = erFreeSlots.map((id) => perp.positionPda(key, new BN(id)).toBase58());
      let privateSetupIncomplete = false;
      if (erVenue === "private") {
        const mine = tee ? await privateSlotsOf(tee, key) : null;
        erSlotAddresses = (mine ?? []).map((s) => s.address);
        erFreeAddresses = (mine ?? []).filter((s) => s.free).map((s) => s.address);
        privateSetupIncomplete = !!mine && mine.length < PRIVATE_SLOT_COUNT;
      }
      // Merge L1 + ER positions (ER overrides L1 for delegated addresses)
      const posMap = new Map<string, Position>();
      for (const p of l1Positions) posMap.set(p.address, p);
      for (const p of erPositions) posMap.set(p.address, p);
      // The rollup's position list can lag a moment behind a close, while the slot read after it is current: a
      // position whose slot is already empty is gone. Showing it would offer a Close that fails (ConstraintHasOne).
      const ghosts = [...dropClosedSlots(posMap, erFreeAddresses), ...hideRecentlyClosed(posMap, recentlyClosed.current)];
      if (ghosts.length) console.debug(`er-ghost ${JSON.stringify(ghosts)}`);
      const positions = [...posMap.values()].sort((a, b) => b.openedAt - a.openedAt);

      const incMap = new Map<string, Position>();
      for (const p of l1Incoming) incMap.set(p.address, p);
      for (const p of erIncoming) incMap.set(p.address, p);
      const incoming = [...incMap.values()].sort((a, b) => b.openedAt - a.openedAt);

      const [guarded, agentSol] = await Promise.all([
        Promise.all(traders.map(async (t) => {
          const w = new PublicKey(t.wallet);
          const gSlotKeys = ER_SLOT_IDS.map((id) => perp.positionPda(w, new BN(id)));
          const [gInfo, gSlotInfos, gLedgerL1] = await Promise.all([
            connection.getAccountInfo(perp.traderPda(w), "confirmed").catch(() => null),
            connection.getMultipleAccountsInfo(gSlotKeys, "confirmed").catch(() => gSlotKeys.map(() => null)),
            perp.fetchErLedger(program, w).catch(() => null),
          ]);
          const gDel = !!gInfo && gInfo.owner.equals(DELEGATION_PROGRAM_ID);
          let gSlotAddrs = gSlotKeys.filter((_, i) => gSlotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)).map((k) => k.toBase58());
          // A backup is a member of the wallet's private accounts, so it reads them with its own TEE token.
          const gVenue = gDel ? await delegationVenue(connection, perp.traderPda(w)) : null;
          const gProg = gVenue === "private" ? tee ?? (privTokenRef.current ? perp.getProgram(teeConnection(privTokenRef.current)) : null) : asiaProgram;
          const [gTrader, gPosL1, gPosEr] = await Promise.all([
            gDel && gProg ? perp.fetchTrader(gProg, w).catch(() => t) : Promise.resolve(t),
            perp.fetchPositions(program, { owner: w }),
            gDel && gProg ? perp.fetchPositions(gProg, { owner: w }).catch(() => []) : Promise.resolve([]),
          ]);
          if (gVenue === "private") gSlotAddrs = gPosEr.map((p) => p.address);
          const gPosMap = new Map<string, Position>();
          for (const p of gPosL1) gPosMap.set(p.address, p);
          for (const p of gPosEr) gPosMap.set(p.address, p);
          return {
            ...(gTrader ?? t),
            positions: [...gPosMap.values()],
            erDelegated: gDel,
            erSlotAddresses: gSlotAddrs,
            pendingErRescue: gLedgerL1?.pendingRescueCollateral ?? 0,
            erVenue: gVenue,
          };
        })),
        agentSession ? connection.getBalance(new PublicKey(agentSession.delegate)).then((l) => l / LAMPORTS_PER_SOL, () => 0) : Promise.resolve(0),
      ]);
      if (current.current === me) {
        setChain({ trader, agentSession, agentSol, erDelegated, erLedger, erFreeSlots, erSlotAddresses, erVenue, erFreeAddresses, privateSetupIncomplete, balance, positions, incoming, guarded, ...delays });
        const onChain = new Set(positions.map((p) => p.address));
        setPendingPositions((prev) => prev.filter((p) => !(p.status === "confirmed" && onChain.has(p.address))));
      }
    } catch (e) { console.warn("refresh failed (keeping last state)", e); /* devnet RPC hiccup */ }
  }, [program, asiaProgram, asiaConn, connection, me]);

  useEffect(() => {
    setChain(empty);
    setPendingPositions([]);
    setAgentKey(me ? loadAgentKey(me) : null);
    refresh();
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh, me]);

  /** Confirm at "confirmed" via our server-side Helius devnet WS/poll endpoint, with client-side 250ms polling fallback. */
  const confirmFast = useCallback(async (sig: string, lastValidBlockHeight: number, raw: Buffer) => {
    const rebroadcast = setInterval(() => {
      connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }, 2000);
    const throwWithLogs = async () => {
      const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
      const err = new Error("Transaction failed") as Error & { transactionLogs?: string[] };
      if (tx?.meta?.logMessages) err.transactionLogs = tx.meta.logMessages;
      throw err;
    };
    try {
      const r = await fetch(`/api/tx/confirm?sig=${encodeURIComponent(sig)}`, { cache: "no-store" }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r?.status === "confirmed") return;
      if (r?.status === "failed") await throwWithLogs();
      for (let i = 0; ; i++) {
        const s = (await connection.getSignatureStatus(sig)).value;
        if (s?.err) await throwWithLogs();
        if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return;
        if (i > 0 && i % 20 === 0 && (await connection.getBlockHeight()) > lastValidBlockHeight) throw new Error("Transaction expired, please try again");
        await new Promise((res) => setTimeout(res, 250));
      }
    } finally {
      clearInterval(rebroadcast);
    }
  }, [connection]);

  /** Shared fast-send pipeline: uses prefetched prices, fee, and blockhash, skips preflight, confirms via /api/tx/confirm. */
  const sendWith = useCallback(async (
    label: string,
    feePayer: PublicKey,
    signTx: (tx: Transaction) => Promise<Transaction>,
    ixs: (Promise<TransactionInstruction> | TransactionInstruction)[],
    priced: string[] = [],
    opts?: SendOpts,
    signAll?: (txs: VersionedTransaction[]) => Promise<VersionedTransaction[]>,
  ) => {
    setToast({ text: `${label}…`, kind: "busy" });
    const opt = opts?.optimistic;
    if (opt) setPendingPositions((prev) => [{ ...opt, status: "pending" }, ...prev.filter((p) => p.address !== opt.address)]);
    if (opts?.closing) setClosingIds((prev) => new Set(prev).add(opts.closing!));
    try {
      const [built, fee] = await Promise.all([Promise.all(ixs), getCachedPriorityFee() ?? priorityFee()]);
      const all = await perp.dropExistingInits(connection, built);
      // Trustless prices: the instructions carry Pyth's sponsored push account. On devnet only a few of those stay
      // fresh, so when one is stale we post a fresh Wormhole-verified update first and point the instruction at it.
      const markets = priced.map((a) => perp.marketOf({ market: a }));
      const statuses = await Promise.all(markets.map((m) => feedStatus(connection, m, "l1")));
      const stale = markets.filter((_, i) => { const st = statuses[i]; return !(st.ok && st.age <= maxAgeOf(markets[i]) - 5); });
      if (stale.length && signAll) {
        setToast({ text: `${label}: fetching a fresh signed Pyth price…`, kind: "busy" });
        const feedIds = stale.map((m) => m.feedId);
        const ups = await fetchPythUpdates(feedIds);
        const oldest = Math.min(...ups.map((u) => u.publishTime));
        // Posting and confirming takes a few seconds, so leave that much of the market's age limit.
        if (Math.floor(Date.now() / 1000) - oldest > Math.min(...stale.map(maxAgeOf)) - 8) throw new Error("No fresh Pyth price for this market right now. Try again in a moment.");
        const micro = Number((fee as TransactionInstruction).data.readBigUInt64LE(1));
        const [built, latest] = await Promise.all([
          buildPostedPriceTxs({ connection, payer: feePayer, feedIds, updates: ups.map((u) => u.update), ixs: all, microLamports: micro }),
          fetchBlockhash(true),
        ]);
        for (const b of built) b.tx.message.recentBlockhash = latest.blockhash;
        setToast({ text: `${label}…`, kind: "busy" });
        const signed = await signAll(built.map((b) => b.tx));
        signed.forEach((tx, i) => { if (built[i].signers.length) tx.sign(built[i].signers); });
        const main = consumerTxIndex(built, perp.PROGRAM_ID);
        const t0 = performance.now();
        let sig = "";
        for (let i = 0; i < signed.length; i++) {
          const raw = Buffer.from(signed[i].serialize());
          const s = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 });
          // Closing the update accounts afterwards only reclaims rent; never fail the trade on it.
          if (i > main) { void confirmFast(s, latest.lastValidBlockHeight, raw).catch(() => {}); continue; }
          await confirmFast(s, latest.lastValidBlockHeight, raw);
          if (i === main) sig = s;
        }
        setLastLatencyMs(Math.round(performance.now() - t0));
        if (opt) setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "confirmed" } : p)));
        setToast({ text: `${label}: done (fresh Pyth price posted)`, kind: "ok", sig });
        void refresh().finally(() => {
          if (opt) setPendingPositions((prev) => prev.filter((p) => p.address !== opt.address));
          if (opts?.closing) setClosingIds((prev) => { const next = new Set(prev); next.delete(opts.closing!); return next; });
        });
        return true;
      }
      const onWait = () => setToast({ text: `${label}: waiting for a fresh Pyth price on Solana…`, kind: "busy" });
      const [, latest] = await Promise.all([Promise.all(priced.map((a) => waitFreshFeed(connection, perp.marketOf({ market: a }), "l1", { onWait }))), fetchBlockhash()]);
      const lastValidBlockHeight = latest.lastValidBlockHeight;
      setToast({ text: `${label}…`, kind: "busy" });
      const raw = (await signTx(new Transaction({ feePayer, blockhash: latest.blockhash, lastValidBlockHeight }).add(fee, ...all))).serialize();
      const t0 = performance.now();
      const sig = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 });
      await confirmFast(sig, lastValidBlockHeight, raw);
      setLastLatencyMs(Math.round(performance.now() - t0));
      if (opt) setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "confirmed" } : p)));
      setToast({ text: `${label}: done`, kind: "ok", sig });
      void refresh().finally(() => {
        if (opt) setPendingPositions((prev) => prev.filter((p) => p.address !== opt.address));
        if (opts?.closing) setClosingIds((prev) => { const next = new Set(prev); next.delete(opts.closing!); return next; });
      });
      return true;
    } catch (e) {
      const msg = explain(e);
      setToast({ text: msg, kind: "error" });
      if (opt) {
        if (msg === "Cancelled in wallet") {
          setPendingPositions((prev) => prev.filter((p) => p.address !== opt.address));
        } else {
          setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "failed", error: msg } : p)));
          setTimeout(() => setPendingPositions((prev) => prev.filter((p) => !(p.address === opt.address && p.status === "failed"))), 7000);
        }
      }
      if (opts?.closing) setClosingIds((prev) => { const next = new Set(prev); next.delete(opts.closing!); return next; });
      return false;
    }
  }, [connection, refresh, chain.maxPriceAge, fetchBlockhash, confirmFast]);

  /** Signs with the main wallet (wallet popup). */
  const send = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!publicKey || !signTransaction) return false;
    return sendWith(label, publicKey, signTransaction, ixs, priced, opts, signAllTransactions);
  }, [publicKey, signTransaction, signAllTransactions, sendWith]);

  /** Signs locally with the browser's approved session key (zero main-wallet popups). */
  const sendAsAgent = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!agentKey) return false;
    return sendWith(label, agentKey.publicKey, async (tx) => { tx.sign(agentKey); return tx; }, ixs, priced, opts, async (txs) => { txs.forEach((t) => t.sign([agentKey])); return txs; });
  }, [agentKey, sendWith]);

  const chainRef = useRef(chain);
  chainRef.current = chain;
  /** Takes a closed position off the screen now, and keeps it off while reads may still return it. */
  const forgetPosition = useCallback((address: string) => {
    const p = chainRef.current.positions.find((x) => x.address === address);
    if (p) recentlyClosed.current.set(address, { openedAt: p.openedAt, until: Date.now() + 60_000 });
    setChain((prev) => ({ ...prev, positions: prev.positions.filter((x) => x.address !== address) }));
  }, []);
  /** Shared ER fast-send pipeline: sends directly to MagicBlock Asia ER (0 base fee, ~10ms blocks), confirms via ER WS, and notifies server. */
  const sendErWith = useCallback(async (
    label: string,
    feePayer: PublicKey,
    signTx: (tx: Transaction) => Promise<Transaction>,
    ixs: (Promise<TransactionInstruction> | TransactionInstruction)[],
    priced: string[] = [],
    opts?: SendOpts,
    connOverride?: Connection,
  ) => {
    const t0 = performance.now();
    const isPrivate = !!connOverride || chain.erVenue === "private";
    const conn = connOverride ?? (chain.erVenue === "private" ? priv.teeConnFor(feePayer) ?? erConn : erConn);
    setToast({ text: `${label} (${isPrivate ? "private" : "ER"})…`, kind: "busy" });
    const opt = opts?.optimistic;
    if (opt) setPendingPositions((prev) => [{ ...opt, status: "pending" }, ...prev.filter((p) => p.address !== opt.address)]);
    if (opts?.closing) setClosingIds((prev) => new Set(prev).add(opts.closing!));
    try {
      // ER prices: the MagicBlock Lazer feed (or the cloned Pyth account) is read by the program inside the ER.
      // The feed updates every few hundred ms, so the trade is sent at once; the program refuses a stale price
      // (StalePrice), and only then do we wait for a fresh one and send again. That saves a round trip per trade.
      const onWait = () => setToast({ text: `${label}: waiting for a fresh price in the ER…`, kind: "busy" });
      const all = await Promise.all(ixs);
      const { sig, retried, tReady, tSigned, tSent } = await sendErTransaction({
        conn,
        sign: (bh) => signTx(new Transaction({ feePayer, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }).add(...all)),
        blockhash: (force) => fetchErBlockhash(conn, force),
        sent: sentErSigs.current,
        priced: priced.length > 0,
        waitFresh: () => Promise.all(priced.map((a) => waitFreshFeed(conn, perp.marketOf({ market: a }), "er", { onWait, headroom: 5 }))),
        pollMs: isPrivate ? 20 : 100,
      });
      const ms = Math.round(performance.now() - t0);
      recordErTiming({ label, venue: isPrivate ? "private" : "fast", total: ms, ready: Math.round(tReady - t0), sign: Math.round(tSigned - tReady), send: Math.round(tSent - tSigned), confirm: Math.round(performance.now() - tSent), ...(retried && { retried }) });
      setLastLatencyMs(ms);
      // A new blockhash for the next trade, fetched now so that trade does not wait for it.
      void fetchErBlockhash(conn, true).catch(() => {});
      if (opts?.closing) forgetPosition(opts.closing);
      if (opt) setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "confirmed" } : p)));
      setToast({ text: `${label}: done (${ms} ms ${isPrivate ? "private" : "ER"})`, kind: "ok", sig, er: !isPrivate });
      // Fire-and-forget server-side ER notification ingestion (no secrets in browser). Never for private trades.
      if (!isPrivate) void fetch("/api/er/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig }) }).catch(() => {});
      void refresh().finally(() => {
        if (opt) setPendingPositions((prev) => prev.filter((p) => p.address !== opt.address));
        if (opts?.closing) setClosingIds((prev) => { const next = new Set(prev); next.delete(opts.closing!); return next; });
      });
      return true;
    } catch (e) {
      // A Close on a position the rollup already closed (an empty slot no longer names the market) is not an error.
      const gone = !!opts?.closing && isAlreadyClosed(e);
      const msg = gone ? "This position was already closed." : explain(e);
      setToast({ text: msg, kind: gone ? "ok" : "error" });
      if (gone) { forgetPosition(opts!.closing!); void refresh(); }
      if (opt) {
        if (msg === "Cancelled in wallet") {
          setPendingPositions((prev) => prev.filter((p) => p.address !== opt.address));
        } else {
          setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "failed", error: msg } : p)));
          setTimeout(() => setPendingPositions((prev) => prev.filter((p) => !(p.address === opt.address && p.status === "failed"))), 7000);
        }
      }
      if (opts?.closing) setClosingIds((prev) => { const next = new Set(prev); next.delete(opts.closing!); return next; });
      return false;
    }
  }, [erConn, refresh, chain.erVenue, priv, fetchErBlockhash, forgetPosition]);

  const sendEr = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!publicKey || !signTransaction) return false;
    return sendErWith(label, publicKey, signTransaction, ixs, priced, opts);
  }, [publicKey, signTransaction, sendErWith]);

  const sendErAsAgent = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!agentKey) return false;
    return sendErWith(label, agentKey.publicKey, async (tx) => { tx.sign(agentKey); return tx; }, ixs, priced, opts);
  }, [agentKey, sendErWith]);

  /** ER trades are bounded by capacity reserved on Solana before the session (audit #1). Reserves as much of the
   *  selected market as this wallet's collateral and the market allow, unless the ErLedger already holds a
   *  reservation there. Must run while the ErLedger is still on Solana. */
  const reserveErCapacity = useCallback(async () => {
    if (!publicKey) return false;
    const ledger = await perp.fetchErLedger(program, publicKey).catch(() => null);
    const held = ledger?.deltas.find((d) => d.market === market.address);
    if (held && (held.reservedLong > 0 || held.reservedShort > 0)) return true;
    const trader = await program.account.trader.fetchNullable(perp.traderPda(publicKey));
    const amount = trader ? await perp.erReservable(program, market.address, trader.collateral) : new BN(0);
    if (amount.isZero()) {
      setToast({ text: `No ${market.symbol} capacity to reserve for Fast Mode: deposit collateral first, or the market is full`, kind: "error" });
      return false;
    }
    return send(`Reserve ${market.symbol} capacity for Fast Mode`, [ix.reserveEr(publicKey, market.address, amount, amount)]);
  }, [publicKey, program, market, ix, send]);

  /** Private session on the MagicBlock TEE. Slots are unlinkable (seeded from a wallet-signature secret) and,
   *  when a session key is approved, created/delegated/claimed by it so the main wallet never touches them. */
  const [privateSetupBusy, setPrivateSetupBusy] = useState(false);
  const startPrivateSession = useCallback(async () => {
    if (!publicKey || !me || !signMessage) return false;
    setPrivateSetupBusy(true);
    try {
      const slots = privateSlots(publicKey, await getSlotSecret(me, signMessage));
      const tPda = perp.traderPda(publicKey), lPda = perp.erLedgerPda(publicKey);
      const infos = await connection.getMultipleAccountsInfo([tPda, lPda, ...slots.map((s) => s.address)], "confirmed");
      const viaAgent = agentReady && !!agentKey;
      const payer = viaAgent ? agentKey!.publicKey : publicKey;
      const l1As = viaAgent ? sendAsAgent : send;
      const owner: Promise<TransactionInstruction>[] = [];
      if (!infos[0]) owner.push(ix.initTrader(publicKey, publicKey));
      if (!infos[1]) owner.push(ix.initErLedger(publicKey));
      if (owner.length && !(await send("Prepare private trading account", owner))) return false;
      if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID) && !(await reserveErCapacity())) return false;
      const fresh = slots.filter((_, i) => !infos[2 + i]);
      if (fresh.length && !(await l1As("Create private position slots", fresh.map((s) => px.initPrivateSlot(payer, s.seed))))) return false;
      const del: Promise<TransactionInstruction>[] = [];
      if (!infos[0]?.owner.equals(DELEGATION_PROGRAM_ID)) del.push(px.delegatePrivateAccount(publicKey, 0));
      if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID)) del.push(px.delegatePrivateAccount(publicKey, 1));
      if (del.length && !(await send("Move your account into the private rollup", del))) return false;
      const slotDel = slots.filter((_, i) => !infos[2 + i]?.owner.equals(DELEGATION_PROGRAM_ID));
      for (let i = 0; i < slotDel.length; i += 2) {
        if (!(await l1As("Move position slots into the private rollup", slotDel.slice(i, i + 2).map((s) => px.delegatePrivateSlot(payer, s.seed))))) return false;
      }
      await waitForOwner(connection, tPda, DELEGATION_PROGRAM_ID, 20_000);
      setToast({ text: "Signing in to the private rollup…", kind: "busy" });
      const tee = teeConnection(await priv.unlock());
      for (const a of [tPda, lPda, ...slots.map((s) => s.address)]) {
        for (let t = 0; t < 40 && !(await tee.getAccountInfo(a).catch(() => null)); t++) await new Promise((r) => setTimeout(r, 750));
      }
      const signer = viaAgent ? agentKey!.publicKey : publicKey;
      const erAs = (label: string, ixs: Promise<TransactionInstruction>[]) => viaAgent
        ? sendErWith(label, agentKey!.publicKey, async (tx) => { tx.sign(agentKey!); return tx; }, ixs, [], undefined, priv.teeConnFor(agentKey!.publicKey) ?? tee)
        : sendErWith(label, publicKey, signTransaction!, ixs, [], undefined, tee);
      if (!(await erAs("Make your account private", [px.setPrivacy(signer, publicKey, [tPda, lPda], [], viaAgent)]))) return false;
      // Claim and make private in the same transaction, so a claimed slot is never readable.
      if (!(await erAs("Make your position slots private", [...slots.map((s) => px.claimSlot(signer, publicKey, s, viaAgent)), px.setPrivacy(signer, publicKey, slots.map((s) => s.address), [], viaAgent)]))) return false;
      setFastMode(true);
      await refresh();
      return true;
    } catch (e) {
      setToast({ text: explain(e), kind: "error" });
      return false;
    } finally {
      setPrivateSetupBusy(false);
      void refresh();
    }
  }, [publicKey, me, signMessage, connection, agentReady, agentKey, ix, px, send, sendAsAgent, sendErWith, signTransaction, priv, refresh, reserveErCapacity]);

  /** Initializes per-user ER ledger + reusable position slots on L1 and delegates them to MagicBlock Asia ER. */
  const startErSession = useCallback(async () => {
    if (!publicKey) return false;
    if (priv.fastVenue === "private") return startPrivateSession();
    const tPda = perp.traderPda(publicKey);
    const lPda = perp.erLedgerPda(publicKey);
    const slotKeys = ER_SLOT_IDS.map((id) => perp.positionPda(publicKey, new BN(id)));
    const infos = await connection.getMultipleAccountsInfo([tPda, lPda, ...slotKeys], "confirmed");
    const initIxs: Promise<TransactionInstruction>[] = [];
    if (!infos[0]) initIxs.push(ix.initTrader(publicKey, publicKey));
    if (!infos[1]) initIxs.push(ix.initErLedger(publicKey));
    for (let i = 0; i < ER_SLOT_IDS.length; i++) {
      if (!infos[2 + i]) initIxs.push(ix.initPositionSlot(publicKey, new BN(ER_SLOT_IDS[i])));
    }
    if (initIxs.length > 0) {
      const ok = await send("Prepare Fast Mode slots", initIxs);
      if (!ok) return false;
    }
    if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID) && !(await reserveErCapacity())) return false;
    // Delegate Trader + ErLedger + 6 slots in batches of 3 to stay comfortably within L1 tx size limits
    const delIxs: Promise<TransactionInstruction>[] = [];
    if (!infos[0]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(publicKey, 0, tPda, ER_VALIDATOR));
    if (!infos[1]?.owner.equals(DELEGATION_PROGRAM_ID)) delIxs.push(ix.delegateAccount(publicKey, 1, lPda, ER_VALIDATOR));
    for (let i = 0; i < ER_SLOT_IDS.length; i++) {
      if (!infos[2 + i]?.owner.equals(DELEGATION_PROGRAM_ID)) {
        delIxs.push(ix.delegateAccount(publicKey, 2, slotKeys[i], ER_VALIDATOR, new BN(ER_SLOT_IDS[i])));
      }
    }
    for (let i = 0; i < delIxs.length; i += 3) {
      const ok = await send("Enable Fast Mode (ER)", delIxs.slice(i, i + 3));
      if (!ok) return false;
    }
    await waitForOwner(connection, tPda, DELEGATION_PROGRAM_ID, 20_000);
    setFastMode(true);
    await refresh();
    return true;
  }, [publicKey, connection, ix, send, refresh, priv.fastVenue, startPrivateSession, reserveErCapacity]);

  /** Commits ER state to L1, optionally undelegating and settling market deltas back into L1 Markets. */
  const commitErSession = useCallback(async (undelegate: boolean) => {
    if (!publicKey) return false;
    if (!undelegate && chain.erVenue === "private") {
      setToast({ text: "Private sessions never snapshot to Solana. Close your positions, then Exit & settle.", kind: "error" });
      return false;
    }
    const stuck = undelegate ? perp.rollupOnlyOpen(chain.positions, chain.erSlotAddresses) : [];
    if (stuck.length > 0) {
      const names = [...new Set(stuck.map((p) => perp.marketOf(p).symbol))].join(" and ");
      setToast({ text: `Close your ${names} position${stuck.length === 1 ? "" : "s"} first: ${names} trades in Fast and Private only.`, kind: "error" });
      return false;
    }
    // Do NOT collapse this into a single 8-PDA commit_er (trader + er_ledger + 6 slots):
    // MagicBlock's ScheduleCommit finalize stage exceeds the 64 account-lock limit
    // (custom program error 0xa0000002 / 2684354562, 71-72 locks) above ~4 PDAs per commit.
    const refs = chain.erSlotAddresses.map((address) => ({ address, market: "" }));
    if (undelegate) {
      for (let i = 0; i < refs.length; i++) {
        const ok = await sendEr(`Undelegate Fast Mode position ${i + 1}/${refs.length}`, [
          ix.undelegatePosition(publicKey, refs[i]),
        ]);
        if (!ok) return false;
      }
      const ok = await sendEr("Settle & exit Fast Mode", [
        ix.commitEr(publicKey, publicKey, [], true, false),
      ]);
      if (!ok) return false;
      setToast({ text: "Waiting for Solana settlement…", kind: "busy" });
      await waitForOwner(connection, perp.traderPda(publicKey), perp.PROGRAM_ID, 30_000);
      const ledger = await perp.fetchErLedger(program, publicKey).catch(() => null);
      if (ledger && ledger.deltas.length > 0) {
        await send("Settle ER market deltas", ledger.deltas.map((d) => ix.settleErMarket(publicKey, d.market)));
      } else {
        setToast({ text: "Settled to Solana: done", kind: "ok" });
      }
      await refresh();
    } else {
      const batches = batchErCommitSlots(refs, ER_COMMIT_MAX_REMAINING);
      for (let i = 0; i < batches.length; i++) {
        const label = batches.length > 1
          ? `Commit ER state to Solana (${i + 1}/${batches.length})`
          : "Commit ER state to Solana";
        const ok = await sendEr(label, [
          ix.commitEr(publicKey, publicKey, batches[i], false, false),
        ]);
        if (!ok) return false;
      }
    }
    return true;
  }, [publicKey, chain.positions, chain.erSlotAddresses, chain.erVenue, sendEr, ix, connection, program, send, refresh]);

  /** Mid-session backup rescue in ER: reassigns positions & locks collateral in ER, undelegates, then claims on L1. */
  const rescueInErFlow = useCallback(async (wallet: PublicKey, backup: PublicKey, slotAddresses: string[], venue: Venue | null = null) => {
    if (!publicKey) return false;
    const refs = slotAddresses.map((address) => ({ address, market: "" }));
    // A private session is rescued on the TEE: the backup is a member and signs in with its own token.
    const ok = venue === "private"
      ? await sendErWith("Emergency rescue (private)", publicKey, signTransaction!, [ix.rescueInEr(publicKey, wallet, refs, true)], [], undefined, teeConnection(priv.token ?? (await priv.unlock())))
      : await sendEr("Emergency rescue (ER)", [ix.rescueInEr(publicKey, wallet, refs, true)]);
    if (!ok) return false;
    setToast({ text: "Waiting for Solana undelegation to claim collateral…", kind: "busy" });
    await waitForOwner(connection, perp.erLedgerPda(wallet), perp.PROGRAM_ID, 30_000);
    const l1Ledger = await perp.fetchErLedger(program, wallet).catch(() => null);
    if (l1Ledger && l1Ledger.pendingRescueCollateral > 0) {
      const backupExists = !!(await connection.getAccountInfo(perp.traderPda(backup), "confirmed"));
      await send("Claim rescued collateral on Solana", [
        ...(backupExists ? [] : [ix.initTrader(publicKey, backup)]),
        ix.claimErRescue(wallet, backup),
      ]);
    }
    await refresh();
    return true;
  }, [publicKey, sendEr, sendErWith, signTransaction, priv, ix, connection, program, send, refresh]);

  /** One main-wallet approval: registers the browser's delegate key on-chain and tops up a tiny gas balance if needed. */
  const approveSession = useCallback(async (durationSecs: number, maxMarginUsd = 0) => {
    if (!publicKey || !me) return false;
    const kp = agentKey ?? loadAgentKey(me) ?? createAgentKey(me);
    const expiresAt = Math.floor(Date.now() / 1000) + durationSecs;
    const sol = await connection.getBalance(kp.publicKey).then((l) => l / LAMPORTS_PER_SOL, () => 0);
    const ixs: (Promise<TransactionInstruction> | TransactionInstruction)[] = [
      ...(chain.trader ? [] : [ix.initTrader(publicKey, publicKey)]),
      ix.approveAgent(publicKey, kp.publicKey, expiresAt, perp.usd(maxMarginUsd)),
      ...(sol < AGENT_MIN_SOL ? [SystemProgram.transfer({ fromPubkey: publicKey, toPubkey: kp.publicKey, lamports: Math.round(AGENT_FUND_SOL * LAMPORTS_PER_SOL) })] : []),
    ];
    const ok = await send("Approve session key", ixs);
    if (ok) setAgentKey(kp);
    return ok;
  }, [publicKey, me, agentKey, connection, chain.trader, ix, send]);

  /** Immediately revokes the on-chain session key, sweeps leftover delegate gas back, and clears browser storage. */
  const revokeSession = useCallback(async () => {
    if (!publicKey || !me) return false;
    const ok = await send("Revoke session key", [ix.revokeAgent(publicKey)]);
    if (!ok) return false;
    const kp = agentKey;
    if (kp) {
      try {
        const lamports = await connection.getBalance(kp.publicKey);
        const fee = 5_000; // exact base fee so the delegate account sweeps cleanly to 0 lamports
        if (lamports > fee) {
          const latest = await fetchBlockhash(true);
          const tx = new Transaction({ feePayer: kp.publicKey, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
            .add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: publicKey, lamports: lamports - fee }));
          tx.sign(kp);
          await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 2 }).catch(() => {});
        }
      } catch { /* best-effort gas sweep */ }
      clearAgentKey(me);
      setAgentKey(null);
    }
    return true;
  }, [publicKey, me, agentKey, connection, ix, send, fetchBlockhash]);


  // ---- social API
  const act = useCallback(async <T,>(action: Action, target = "", data: object = {}): Promise<T | null> => {
    if (!publicKey || !signMessage) return null;
    try {
      const message = buildMessage({ action, target, data: JSON.stringify(data), domain: location.host, time: Date.now(), nonce: crypto.randomUUID() });
      const signature = bs58.encode(await signMessage(new TextEncoder().encode(message)));
      const r = await fetch("/api/action", { method: "POST", body: JSON.stringify({ wallet: publicKey.toBase58(), message, signature }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      return j;
    } catch (e) {
      setToast({ text: explain(e), kind: "error" });
      return null;
    }
  }, [publicKey, signMessage]);

  const get = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T | null> => {
    if (!session) return null;
    const r = await fetch(path, { ...init, headers: { authorization: `Bearer ${session}` } }).catch(() => null);
    if (r?.status === 401) { sessionStorage.removeItem(`session:${me}`); setAuth(null); }
    return r?.ok ? r.json() : null;
  }, [session, me]);

  useEffect(() => {
    setInbox(null);
    const token = me && sessionStorage.getItem(`session:${me}`);
    setAuth(me && token ? { me, token } : null);
  }, [me]);
  const signIn = useCallback(async () => {
    const r = await act<{ session: string }>("sign_in");
    if (r && me) { sessionStorage.setItem(`session:${me}`, r.session); setAuth({ me, token: r.session }); }
  }, [act, me]);

  const refreshInbox = useCallback(async () => {
    const i = await get<Inbox>("/api/inbox");
    if (i && current.current === me) setInbox(i);
  }, [get, me]);
  useEffect(() => {
    refreshInbox();
    const t = setInterval(refreshInbox, 8000);
    return () => clearInterval(t);
  }, [refreshInbox]);

  // ---- private mode: open into the next free slot, sign in once, and keep on-chain viewers in sync with visibility
  const erOpenIx = useCallback((signer: PublicKey, order: { id: BN; long: boolean; size: BN; margin: BN; limit?: BN }, useAgent: boolean) =>
    chain.erVenue === "private"
      ? erOpenPrivate(program, signer, publicKey!, market, new PublicKey(chain.erFreeAddresses[0]), order, useAgent)
      : ix.erOpen(signer, publicKey!, market, { ...order, id: new BN(chain.erFreeSlots[0]) }, useAgent), [chain.erVenue, chain.erFreeAddresses, chain.erFreeSlots, program, publicKey, market, ix]);

  const unlockTried = useRef<string | null>(null);
  useEffect(() => {
    if (chain.erVenue !== "private" || priv.token || !me || unlockTried.current === me) return;
    unlockTried.current = me;
    priv.unlock().then(() => refresh(), () => setToast({ text: "Sign in to the private rollup to see your private positions", kind: "error" }));
  }, [chain.erVenue, priv, me, refresh]);

  const [viewers, setViewers] = useState<string[]>([]);
  useEffect(() => { setViewers(me ? JSON.parse(localStorage.getItem(`stalkit-synced-viewers:${me}`) ?? "[]") : []); }, [me]);
  /** Rewrites the on-chain member list: trader + ledger stay owner/backup/keeper/session key; positions add the viewers. */
  const syncViewers = useCallback(async (visibility?: Visibility) => {
    if (!publicKey || !me || chain.erVenue !== "private" || !chain.erSlotAddresses.length) return false;
    const vis = (visibility ?? inbox?.me?.visibility ?? "public") as Visibility;
    const aud = (await get<{ followers: string[]; following: string[] }>("/api/privacy/audience")) ?? { followers: [], following: [] };
    const list = viewersFor(vis, aud, loadManualViewers(me), me);
    const viaAgent = agentReady && !!agentKey, signer = viaAgent ? agentKey!.publicKey : publicKey;
    const ixs = [
      px.setPrivacy(signer, publicKey, [perp.traderPda(publicKey), perp.erLedgerPda(publicKey)], [], viaAgent),
      px.setPrivacy(signer, publicKey, chain.erSlotAddresses.map((a) => new PublicKey(a)), list.map((w) => new PublicKey(w)), viaAgent),
    ];
    const ok = await (viaAgent ? sendErAsAgent : sendEr)(`Update who can see your positions (${list.length} viewer${list.length === 1 ? "" : "s"})`, ixs);
    if (ok) { setViewers(list); localStorage.setItem(`stalkit-synced-viewers:${me}`, JSON.stringify(list)); }
    return ok;
  }, [publicKey, me, chain.erVenue, chain.erSlotAddresses, inbox, get, agentReady, agentKey, px, sendEr, sendErAsAgent]);
  const lastVisibility = useRef<string | null>(null);
  useEffect(() => {
    const v = inbox?.me?.visibility ?? null;
    if (v && lastVisibility.current && v !== lastVisibility.current && chain.erVenue === "private") void syncViewers(v as Visibility);
    lastVisibility.current = v;
  }, [inbox?.me?.visibility, chain.erVenue, syncViewers]);

  useEffect(() => {
    if (!toast || toast.kind === "busy") return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  return {
    me, publicKey, market, setMarket, prices, pendingPositions, closingIds, ...chain,
    fastMode, setFastMode, lastLatencyMs, startErSession, startPrivateSession, privateSetupBusy, commitErSession, rescueInErFlow, sendEr, sendErAsAgent,
    priv, erOpenIx, viewers, syncViewers,
    agentKey, agentReady, approveSession, revokeSession, sendAsAgent,
    ix, send, refresh, act, get, session, signIn, inbox, refreshInbox, toast, setToast,
  };
}

/** The owner's private slots as the TEE shows them to the owner (claimed slots carry the owner inside). */
async function privateSlotsOf(p: perp.PerpProgram, owner: PublicKey) {
  // null = could not read (unknown), so a failed read is never mistaken for "no slots".
  const all = await p.account.position.all([{ dataSize: 8 + 145 + 33 }, { memcmp: { offset: 8, bytes: owner.toBase58() } }]).catch(() => null);
  return all?.map((a) => ({ address: a.publicKey.toBase58(), free: a.account.size.isZero() }));
}

export type ErTiming = { label: string; venue: "fast" | "private"; total: number; ready: number; sign: number; send: number; confirm: number; retried?: boolean };
/** Phase timings of the last rollup sends (ms): ready = price check + blockhash, sign, send (RPC returns), confirm.
 *  Kept on window.__erTimings (last 50) for profiling; scripts/ui-regression.ts prints them. */
function recordErTiming(t: ErTiming) {
  if (typeof window === "undefined") return;
  const w = window as unknown as { __erTimings?: ErTiming[] };
  w.__erTimings = [...(w.__erTimings ?? []), t].slice(-50);
  console.debug(`er-timing ${JSON.stringify(t)}`);
}

function explain(e: unknown): string {
  const err = e as { message?: string; logs?: string[]; transactionLogs?: string[] };
  const text = [err?.message, ...(err?.transactionLogs ?? err?.logs ?? [])].join("\n");
  const anchor = text.match(/Error Message: (.+?)\.?(\n|"|$)/)?.[1];
  if (/StalePrice/.test(text)) return "The price got too old before the transaction landed. Please try again.";
  if (anchor) return anchor;
  if (/no record of a prior credit|insufficient (lamports|funds for (fee|rent))/i.test(text)) return "This wallet needs devnet SOL for fees. Get some free at faucet.solana.com";
  if (/reject|declined|denied/i.test(text)) return "Cancelled in wallet";
  return (err?.message || "Something went wrong").split("\n")[0].slice(0, 160);
}

const Ctx = createContext<ReturnType<typeof useAppState> | null>(null);
export const useApp = () => useContext(Ctx)!;
export function AppState({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={useAppState()}>{children}</Ctx.Provider>;
}
