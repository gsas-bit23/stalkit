"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { BN } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { clearAgentKey, createAgentKey, loadAgentKey } from "@/lib/agent";
import { buildMessage, type Action } from "@/lib/auth-message";
import { batchErCommitSlots, confirmErFast, DELEGATION_PROGRAM_ID, ER_COMMIT_MAX_REMAINING, ER_SLOT_IDS, ER_VALIDATOR, getErConnection, waitForOwner } from "@/lib/er";
import * as perp from "@/lib/perp";
import { getCachedPriorityFee, prefetchPriorityFee, priorityFee } from "@/lib/fees";
import { ageOf, DEFAULT_MAX_AGE, fetchSigned, freshPrice, localTime, pickFreshCached, priceInstruction, type SignedPrice } from "@/lib/oracle";
import type { AgentSession, ErLedger, Market, Position, Prices, Trader } from "@/lib/perp";

export type Protected = Trader & { positions: Position[]; erDelegated?: boolean; erSlotAddresses?: string[]; pendingErRescue?: number };
export type PendingPosition = Position & { status: "pending" | "confirmed" | "failed"; error?: string };
export type SendOpts = { optimistic?: Position; closing?: string };
type Chain = {
  trader: Trader | null; agentSession: AgentSession | null; agentSol: number;
  erDelegated: boolean; erLedger: ErLedger | null; erFreeSlots: number[]; erSlotAddresses: string[];
  balance: number; positions: Position[]; incoming: Position[]; guarded: Protected[];
  transferDelay: number; backupDelay: number; maxPriceAge: number; deployed: boolean;
};
export type Notification = { id: number; kind: string; actor: string; payload: { sig?: string; symbol?: string | null } | null; read: boolean; created_at: string };
export type Thread = { peer: string; body: string; sender: string; created_at: string };
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: string };
type Inbox = { notifications: Notification[]; threads: Thread[]; me: Profile | null };
type Toast = { text: string; kind: "ok" | "error" | "busy"; sig?: string; er?: boolean };

const empty: Chain = {
  trader: null, agentSession: null, agentSol: 0,
  erDelegated: false, erLedger: null, erFreeSlots: [], erSlotAddresses: [],
  balance: 0, positions: [], incoming: [], guarded: [],
  transferDelay: 600, backupDelay: 600, maxPriceAge: DEFAULT_MAX_AGE, deployed: true,
};
const AGENT_FUND_SOL = 0.02;
const AGENT_MIN_SOL = 0.01;

function useAppState() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signMessage } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const program = useMemo(() => perp.getProgram(connection), [connection]);
  const erConn = useMemo(() => getErConnection(), []);
  const erProgram = useMemo(() => perp.getProgram(erConn), [erConn]);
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
  const [session, setSession] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const current = useRef(me);
  current.current = me;
  const signedPricesRef = useRef<Map<string, SignedPrice>>(new Map());
  const blockhashRef = useRef<{ blockhash: string; lastValidBlockHeight: number; at: number } | null>(null);
  const erBlockhashRef = useRef<{ blockhash: string; lastValidBlockHeight: number; at: number } | null>(null);

  // ---- prefetch signed prices every 2s so pressing Trade needs no extra price round trip
  useEffect(() => {
    const tick = () => fetchSigned().then((all) => {
      const signed = new Map<string, SignedPrice>();
      const map: Prices = {};
      for (const s of all) {
        signed.set(s.market, s);
        map[s.market] = { price: Number(s.price) * 10 ** s.expo, conf: Number(s.conf) * 10 ** s.expo, publishedAt: localTime(s) };
      }
      signedPricesRef.current = signed;
      setPrices(map);
    }).catch(() => {});
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, []);

  // ---- prefetch priority fee (20s) and recent blockhash (15s) in the background
  useEffect(() => {
    prefetchPriorityFee().catch(() => {});
    const t = setInterval(() => { prefetchPriorityFee().catch(() => {}); }, 20_000);
    return () => clearInterval(t);
  }, []);

  const fetchBlockhash = useCallback(async (force = false) => {
    if (!force && blockhashRef.current && Date.now() - blockhashRef.current.at < 25_000) return blockhashRef.current;
    const latest = await connection.getLatestBlockhash("confirmed");
    blockhashRef.current = { ...latest, at: Date.now() };
    return blockhashRef.current;
  }, [connection]);

  const fetchErBlockhash = useCallback(async (force = false) => {
    if (!force && erBlockhashRef.current && Date.now() - erBlockhashRef.current.at < 15_000) return erBlockhashRef.current;
    const latest = await erConn.getLatestBlockhash("confirmed");
    erBlockhashRef.current = { ...latest, at: Date.now() };
    return erBlockhashRef.current;
  }, [erConn]);

  useEffect(() => {
    fetchBlockhash(true).catch(() => {});
    fetchErBlockhash(true).catch(() => {});
    const t = setInterval(() => {
      fetchBlockhash(true).catch(() => {});
      fetchErBlockhash(true).catch(() => {});
    }, 15_000);
    return () => clearInterval(t);
  }, [fetchBlockhash, fetchErBlockhash]);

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
      const erSlotAddresses = slotKeys.filter((_, i) => slotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)).map((k) => k.toBase58());
      const readProg = erDelegated ? erProgram : program;
      const [trader, erLedger, erPositions, erIncoming] = await Promise.all([
        perp.fetchTrader(readProg, key).catch(() => perp.fetchTrader(program, key)),
        perp.fetchErLedger(readProg, key).catch(() => perp.fetchErLedger(program, key)),
        erDelegated ? perp.fetchPositions(erProgram, { owner: key }).catch(() => []) : Promise.resolve([]),
        perp.fetchPositions(erProgram, { incomingTo: key }).catch(() => []),
      ]);
      // Determine which delegated ER slots are empty and owned by `me`
      const erFreeSlots: number[] = [];
      if (erDelegated && erSlotAddresses.length > 0) {
        const erSlotInfos = await erConn.getMultipleAccountsInfo(slotKeys, "confirmed").catch(() => slotKeys.map(() => null));
        for (let i = 0; i < ER_SLOT_IDS.length; i++) {
          if (!slotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)) continue;
          const info = erSlotInfos[i];
          if (!info) continue;
          try {
            const dec = erProgram.coder.accounts.decode("position", info.data);
            if (dec.size.eqn(0) && (dec.owner.equals(key) || dec.owner.equals(PublicKey.default))) {
              erFreeSlots.push(ER_SLOT_IDS[i]);
            }
          } catch { /* ignore */ }
        }
      }
      // Merge L1 + ER positions (ER overrides L1 for delegated addresses)
      const posMap = new Map<string, Position>();
      for (const p of l1Positions) posMap.set(p.address, p);
      for (const p of erPositions) posMap.set(p.address, p);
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
          const gSlotAddrs = gSlotKeys.filter((_, i) => gSlotInfos[i]?.owner.equals(DELEGATION_PROGRAM_ID)).map((k) => k.toBase58());
          const [gTrader, gPosL1, gPosEr] = await Promise.all([
            gDel ? perp.fetchTrader(erProgram, w).catch(() => t) : Promise.resolve(t),
            perp.fetchPositions(program, { owner: w }),
            gDel ? perp.fetchPositions(erProgram, { owner: w }).catch(() => []) : Promise.resolve([]),
          ]);
          const gPosMap = new Map<string, Position>();
          for (const p of gPosL1) gPosMap.set(p.address, p);
          for (const p of gPosEr) gPosMap.set(p.address, p);
          return {
            ...(gTrader ?? t),
            positions: [...gPosMap.values()],
            erDelegated: gDel,
            erSlotAddresses: gSlotAddrs,
            pendingErRescue: gLedgerL1?.pendingRescueCollateral ?? 0,
          };
        })),
        agentSession ? connection.getBalance(new PublicKey(agentSession.delegate)).then((l) => l / LAMPORTS_PER_SOL, () => 0) : Promise.resolve(0),
      ]);
      if (current.current === me) {
        setChain({ trader, agentSession, agentSol, erDelegated, erLedger, erFreeSlots, erSlotAddresses, balance, positions, incoming, guarded, ...delays });
        const onChain = new Set(positions.map((p) => p.address));
        setPendingPositions((prev) => prev.filter((p) => !(p.status === "confirmed" && onChain.has(p.address))));
      }
    } catch { /* devnet RPC hiccup: keep the last good state */ }
  }, [program, erProgram, erConn, connection, me]);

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
  ) => {
    setToast({ text: `${label}…`, kind: "busy" });
    const opt = opts?.optimistic;
    if (opt) setPendingPositions((prev) => [{ ...opt, status: "pending" }, ...prev.filter((p) => p.address !== opt.address)]);
    if (opts?.closing) setClosingIds((prev) => new Set(prev).add(opts.closing!));
    try {
      const [all, fee] = await Promise.all([Promise.all(ixs), getCachedPriorityFee() ?? priorityFee()]);
      let raw: Buffer, lastValidBlockHeight: number;
      for (let tries = 1; ; tries++) {
        const onWait = () => setToast({ text: `${label}: waiting for the next Pyth price…`, kind: "busy" });
        const resolvePrice = (marketAddr: string) => {
          if (tries === 1) {
            const cached = pickFreshCached(signedPricesRef.current.get(marketAddr), chain.maxPriceAge, 10);
            if (cached) return Promise.resolve(cached);
          }
          return freshPrice(perp.marketOf({ market: marketAddr }).symbol, { maxAge: chain.maxPriceAge, onWait });
        };
        const [signed, latest] = await Promise.all([Promise.all(priced.map(resolvePrice)), fetchBlockhash(tries > 1)]);
        lastValidBlockHeight = latest.lastValidBlockHeight;
        if (tries === 1) setToast({ text: `${label}…`, kind: "busy" });
        raw = (await signTx(new Transaction({ feePayer, blockhash: latest.blockhash, lastValidBlockHeight }).add(fee, ...signed.map(priceInstruction), ...all))).serialize();
        // The wallet window may have been open for a while. The program would refuse the old price, so ask again with a new one.
        if (!signed.some((p) => ageOf(p) > chain.maxPriceAge - 3)) break;
        if (tries === 3) throw new Error("The price expired before the wallet signed. Please try again.");
        setToast({ text: "The price expired while you were signing. Please sign again with the new one.", kind: "busy" });
      }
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
    return sendWith(label, publicKey, signTransaction, ixs, priced, opts);
  }, [publicKey, signTransaction, sendWith]);

  /** Signs locally with the browser's approved session key (zero main-wallet popups). */
  const sendAsAgent = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!agentKey) return false;
    return sendWith(label, agentKey.publicKey, async (tx) => { tx.sign(agentKey); return tx; }, ixs, priced, opts);
  }, [agentKey, sendWith]);

  /** Shared ER fast-send pipeline: sends directly to MagicBlock Asia ER (0 base fee, ~10ms blocks), confirms via ER WS, and notifies server. */
  const sendErWith = useCallback(async (
    label: string,
    feePayer: PublicKey,
    signTx: (tx: Transaction) => Promise<Transaction>,
    ixs: (Promise<TransactionInstruction> | TransactionInstruction)[],
    priced: string[] = [],
    opts?: SendOpts,
  ) => {
    const t0 = performance.now();
    setToast({ text: `${label} (ER)…`, kind: "busy" });
    const opt = opts?.optimistic;
    if (opt) setPendingPositions((prev) => [{ ...opt, status: "pending" }, ...prev.filter((p) => p.address !== opt.address)]);
    if (opts?.closing) setClosingIds((prev) => new Set(prev).add(opts.closing!));
    try {
      const all = await Promise.all(ixs);
      let raw: Buffer;
      for (let tries = 1; ; tries++) {
        const onWait = () => setToast({ text: `${label}: waiting for the next Pyth price…`, kind: "busy" });
        const resolvePrice = (marketAddr: string) => {
          if (tries === 1) {
            const cached = pickFreshCached(signedPricesRef.current.get(marketAddr), chain.maxPriceAge, 10);
            if (cached) return Promise.resolve(cached);
          }
          return freshPrice(perp.marketOf({ market: marketAddr }).symbol, { maxAge: chain.maxPriceAge, onWait });
        };
        const [signed, latest] = await Promise.all([Promise.all(priced.map(resolvePrice)), fetchErBlockhash(tries > 1)]);
        raw = (await signTx(new Transaction({ feePayer, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(...signed.map(priceInstruction), ...all))).serialize();
        if (!signed.some((p) => ageOf(p) > chain.maxPriceAge - 3)) break;
        if (tries === 3) throw new Error("The price expired before the wallet signed. Please try again.");
      }
      const sig = await erConn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 2 });
      await confirmErFast(erConn, sig);
      const ms = Math.round(performance.now() - t0);
      setLastLatencyMs(ms);
      if (opt) setPendingPositions((prev) => prev.map((p) => (p.address === opt.address ? { ...p, status: "confirmed" } : p)));
      setToast({ text: `${label}: done (${ms} ms ER)`, kind: "ok", sig, er: true });
      // Fire-and-forget server-side ER notification ingestion (no secrets in browser)
      void fetch("/api/er/notify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sig }) }).catch(() => {});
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
  }, [erConn, refresh, chain.maxPriceAge, fetchErBlockhash]);

  const sendEr = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!publicKey || !signTransaction) return false;
    return sendErWith(label, publicKey, signTransaction, ixs, priced, opts);
  }, [publicKey, signTransaction, sendErWith]);

  const sendErAsAgent = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[], priced: string[] = [], opts?: SendOpts) => {
    if (!agentKey) return false;
    return sendErWith(label, agentKey.publicKey, async (tx) => { tx.sign(agentKey); return tx; }, ixs, priced, opts);
  }, [agentKey, sendErWith]);

  /** Initializes per-user ER ledger + reusable position slots on L1 and delegates them to MagicBlock Asia ER. */
  const startErSession = useCallback(async () => {
    if (!publicKey) return false;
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
  }, [publicKey, connection, ix, send, refresh]);

  /** Commits ER state to L1, optionally undelegating and settling market deltas back into L1 Markets. */
  const commitErSession = useCallback(async (undelegate: boolean) => {
    if (!publicKey) return false;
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
  }, [publicKey, chain.erSlotAddresses, sendEr, ix, connection, program, send, refresh]);

  /** Mid-session backup rescue in ER: reassigns positions & locks collateral in ER, undelegates, then claims on L1. */
  const rescueInErFlow = useCallback(async (wallet: PublicKey, backup: PublicKey, slotAddresses: string[]) => {
    if (!publicKey) return false;
    const refs = slotAddresses.map((address) => ({ address, market: "" }));
    const ok = await sendEr("Emergency rescue (ER)", [ix.rescueInEr(publicKey, wallet, refs, true)]);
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
  }, [publicKey, sendEr, ix, connection, program, send, refresh]);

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

  const agentReady = !!(chain.agentSession && agentKey && chain.agentSession.delegate === agentKey.publicKey.toBase58());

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
    if (r?.status === 401) { sessionStorage.removeItem(`session:${me}`); setSession(null); }
    return r?.ok ? r.json() : null;
  }, [session, me]);

  useEffect(() => { setInbox(null); setSession(me && sessionStorage.getItem(`session:${me}`)); }, [me]);
  const signIn = useCallback(async () => {
    const r = await act<{ session: string }>("sign_in");
    if (r && me) { sessionStorage.setItem(`session:${me}`, r.session); setSession(r.session); }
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

  useEffect(() => {
    if (!toast || toast.kind === "busy") return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  return {
    me, publicKey, market, setMarket, prices, pendingPositions, closingIds, ...chain,
    fastMode, setFastMode, lastLatencyMs, startErSession, commitErSession, rescueInErFlow, sendEr, sendErAsAgent,
    agentKey, agentReady, approveSession, revokeSession, sendAsAgent,
    ix, send, refresh, act, get, session, signIn, inbox, refreshInbox, toast, setToast,
  };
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
