"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { buildMessage, type Action } from "@/lib/auth-message";
import * as perp from "@/lib/perp";
import type { Position, PythPrice, Trader } from "@/lib/perp";

export type Protected = Trader & { positions: Position[] };
type Chain = {
  trader: Trader | null; balance: number; positions: Position[]; incoming: Position[]; guarded: Protected[];
  transferDelay: number; backupDelay: number; deployed: boolean;
};
export type Notification = { id: number; kind: string; actor: string; read: boolean; created_at: string };
export type Thread = { peer: string; body: string; sender: string; created_at: string };
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: string };
type Inbox = { notifications: Notification[]; threads: Thread[]; me: Profile | null };
type Toast = { text: string; kind: "ok" | "error" | "busy"; sig?: string };

const empty: Chain = { trader: null, balance: 0, positions: [], incoming: [], guarded: [], transferDelay: 600, backupDelay: 600, deployed: true };

function useAppState() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, signMessage } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const program = useMemo(() => perp.getProgram(connection), [connection]);
  const ix = useMemo(() => perp.instructions(program), [program]);

  const [price, setPrice] = useState<PythPrice | null>(null);
  const [chain, setChain] = useState<Chain>(empty);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const current = useRef(me);
  current.current = me;

  // ---- on-chain polling
  useEffect(() => {
    const tick = () => perp.fetchPrice(connection).then(setPrice).catch(() => {});
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, [connection]);

  const refresh = useCallback(async () => {
    try {
      const market = await program.account.market.fetchNullable(perp.MARKET);
      const delays = { transferDelay: market?.transferDelay.toNumber() ?? 600, backupDelay: market?.backupDelay.toNumber() ?? 600, deployed: !!market };
      if (!me || !market) return setChain({ ...empty, ...delays });
      const key = new PublicKey(me);
      const [trader, positions, incoming, traders, balance] = await Promise.all([
        perp.fetchTrader(program, key), perp.fetchPositions(program, { owner: key }), perp.fetchPositions(program, { incomingTo: key }),
        perp.fetchProtected(program, key), connection.getTokenAccountBalance(perp.tokenAccount(key)).then((b) => b.value.uiAmount ?? 0, () => 0),
      ]);
      const guarded = await Promise.all(traders.map(async (t) => ({ ...t, positions: await perp.fetchPositions(program, { owner: new PublicKey(t.wallet) }) })));
      if (current.current === me) setChain({ trader, balance, positions, incoming, guarded, ...delays });
    } catch { /* public devnet RPC hiccup: keep the last good state */ }
  }, [program, connection, me]);

  useEffect(() => {
    setChain(empty);
    refresh();
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  /** Signs with the wallet, sends through our own devnet RPC (never the wallet's network), waits for confirmation. */
  const send = useCallback(async (label: string, ixs: (Promise<TransactionInstruction> | TransactionInstruction)[]) => {
    if (!publicKey || !signTransaction) return false;
    setToast({ text: `${label}…`, kind: "busy" });
    try {
      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
      const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...(await Promise.all(ixs)));
      const sig = await connection.sendRawTransaction((await signTransaction(tx)).serialize());
      for (;;) {
        const s = (await connection.getSignatureStatus(sig)).value;
        if (s?.err) throw new Error("Transaction failed");
        if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") break;
        if ((await connection.getBlockHeight()) > lastValidBlockHeight) throw new Error("Transaction expired, please try again");
        await new Promise((r) => setTimeout(r, 1000));
      }
      setToast({ text: `${label}: done`, kind: "ok", sig });
      await refresh();
      return true;
    } catch (e) {
      setToast({ text: explain(e), kind: "error" });
      return false;
    }
  }, [publicKey, signTransaction, connection, refresh]);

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

  return { me, publicKey, price, ...chain, ix, send, refresh, act, get, session, signIn, inbox, refreshInbox, toast, setToast };
}

function explain(e: unknown): string {
  const err = e as { message?: string; logs?: string[]; transactionLogs?: string[] };
  const text = [err?.message, ...(err?.transactionLogs ?? err?.logs ?? [])].join("\n");
  const anchor = text.match(/Error Message: (.+?)\.?(\n|"|$)/)?.[1];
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
