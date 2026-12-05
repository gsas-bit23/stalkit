"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { clearAgentKey, createAgentKey, loadAgentKey } from "@/lib/agent";
import { buildMessage, type Action } from "@/lib/auth-message";
import * as perp from "@/lib/perp";
import { getCachedPriorityFee, prefetchPriorityFee, priorityFee } from "@/lib/fees";
import { ageOf, DEFAULT_MAX_AGE, fetchSigned, freshPrice, localTime, pickFreshCached, priceInstruction, type SignedPrice } from "@/lib/oracle";
import type { AgentSession, Market, Position, Prices, Trader } from "@/lib/perp";

export type Protected = Trader & { positions: Position[] };
export type PendingPosition = Position & { status: "pending" | "confirmed" | "failed"; error?: string };
export type SendOpts = { optimistic?: Position; closing?: string };
type Chain = {
  trader: Trader | null; agentSession: AgentSession | null; agentSol: number;
  balance: number; positions: Position[]; incoming: Position[]; guarded: Protected[];
  transferDelay: number; backupDelay: number; maxPriceAge: number; deployed: boolean;
};
export type Notification = { id: number; kind: string; actor: string; payload: { sig?: string; symbol?: string | null } | null; read: boolean; created_at: string };
export type Thread = { peer: string; body: string; sender: string; created_at: string };
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: string };
type Inbox = { notifications: Notification[]; threads: Thread[]; me: Profile | null };
type Toast = { text: string; kind: "ok" | "error" | "busy"; sig?: string };

const empty: Chain = { trader: null, agentSession: null, agentSol: 0, balance: 0, positions: [], incoming: [], guarded: [], transferDelay: 600, backupDelay: 600, maxPriceAge: DEFAULT_MAX_AGE, deployed: true };
const AGENT_FUND_SOL = 0.02;
const AGENT_MIN_SOL = 0.01;

function useAppState() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signMessage } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const program = useMemo(() => perp.getProgram(connection), [connection]);
  const ix = useMemo(() => perp.instructions(program), [program]);

  const [market, setMarket] = useState<Market>(perp.MARKETS[0]);
  const [prices, setPrices] = useState<Prices>({});
  const [pendingPositions, setPendingPositions] = useState<PendingPosition[]>([]);
  const [closingIds, setClosingIds] = useState<Set<string>>(() => new Set());
  const [chain, setChain] = useState<Chain>(empty);
  const [agentKey, setAgentKey] = useState<Keypair | null>(null);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const current = useRef(me);
  current.current = me;
  const signedPricesRef = useRef<Map<string, SignedPrice>>(new Map());
  const blockhashRef = useRef<{ blockhash: string; lastValidBlockHeight: number; at: number } | null>(null);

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

  useEffect(() => {
    fetchBlockhash(true).catch(() => {});
    const t = setInterval(() => { fetchBlockhash(true).catch(() => {}); }, 15_000);
    return () => clearInterval(t);
  }, [fetchBlockhash]);

  const refresh = useCallback(async () => {
    try {
      const [protocol, oracle] = await Promise.all([program.account.protocol.fetchNullable(perp.PROTOCOL), program.account.oracle.fetchNullable(perp.ORACLE)]);
      const delays = { transferDelay: protocol?.transferDelay.toNumber() ?? 600, backupDelay: protocol?.backupDelay.toNumber() ?? 600, maxPriceAge: oracle?.maxPriceAge.toNumber() ?? DEFAULT_MAX_AGE, deployed: !!protocol };
      if (!me || !protocol) return setChain({ ...empty, ...delays });
      const key = new PublicKey(me);
      const [trader, agentSession, positions, incoming, traders, balance] = await Promise.all([
        perp.fetchTrader(program, key), perp.fetchAgentSession(program, key),
        perp.fetchPositions(program, { owner: key }), perp.fetchPositions(program, { incomingTo: key }),
        perp.fetchProtected(program, key), connection.getTokenAccountBalance(perp.tokenAccount(key)).then((b) => b.value.uiAmount ?? 0, () => 0),
      ]);
      const [guarded, agentSol] = await Promise.all([
        Promise.all(traders.map(async (t) => ({ ...t, positions: await perp.fetchPositions(program, { owner: new PublicKey(t.wallet) }) }))),
        agentSession ? connection.getBalance(new PublicKey(agentSession.delegate)).then((l) => l / LAMPORTS_PER_SOL, () => 0) : Promise.resolve(0),
      ]);
      if (current.current === me) {
        setChain({ trader, agentSession, agentSol, balance, positions, incoming, guarded, ...delays });
        const onChain = new Set(positions.map((p) => p.address));
        setPendingPositions((prev) => prev.filter((p) => !(p.status === "confirmed" && onChain.has(p.address))));
      }
    } catch { /* devnet RPC hiccup: keep the last good state */ }
  }, [program, connection, me]);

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
      const sig = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 3 });
      await confirmFast(sig, lastValidBlockHeight, raw);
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
