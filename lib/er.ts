import { Connection, PublicKey, type Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { probeFetch } from "./probe-abort";

/** MagicBlock Devnet Asia Ephemeral Rollup (verified in magicblock-spike.md). No API key required. */
export const ER_RPC_URL = "https://devnet-as.magicblock.app";
export const ER_WS_URL = "wss://devnet-as.magicblock.app";
export const ER_VALIDATOR = new PublicKey("MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT_ID = new PublicKey("MagicContext1111111111111111111111111111111");

/** Reusable pre-allocated Position PDA slot IDs delegated once when starting a Fast Mode (ER) session. */
export const ER_SLOT_IDS = [1_000_000, 1_000_001, 1_000_002, 1_000_003, 1_000_004, 1_000_005] as const;

/**
 * Max position remaining accounts per `commit_er` CPI.
 * MagicBlock's ScheduleCommit finalize stage exceeds the 64 account-lock limit
 * (`custom program error: 0xa0000002` / 2684354562) when committing all 8 PDAs
 * (`trader` + `er_ledger` + 6 slots) at once (71-72 locks). Capping at 2 remaining
 * accounts keeps each commit to at most 4 PDAs (`trader` + `er_ledger` + 2 slots).
 */
export const ER_COMMIT_MAX_REMAINING = 2;

/** Splits delegated ER slot refs into commit batches of at most `maxPerBatch` (always at least one batch so trader + ledger still commit when empty). */
export function batchErCommitSlots<T>(items: readonly T[], maxPerBatch = ER_COMMIT_MAX_REMAINING): T[][] {
  const step = Math.max(1, maxPerBatch);
  if (items.length === 0) return [[]];
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    batches.push(items.slice(i, i + step));
  }
  return batches;
}

export const erExplorerTx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(ER_RPC_URL)}`;

let _erConn: Connection | null = null;
export function getErConnection(): Connection {
  if (!_erConn) {
    _erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL, fetch: probeFetch });
  }
  return _erConn;
}

export async function isDelegated(connection: Connection, pubkey: PublicKey): Promise<boolean> {
  const info = await connection.getAccountInfo(pubkey, "confirmed").catch(() => null);
  return !!info && info.owner.equals(DELEGATION_PROGRAM_ID);
}

/** Waits until `pubkey` is owned by `expectedOwner` on `connection` (used after delegate or undelegate). */
export async function waitForOwner(
  connection: Connection,
  pubkey: PublicKey,
  expectedOwner: PublicKey,
  timeoutMs = 30_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const info = await connection.getAccountInfo(pubkey, "confirmed").catch(() => null);
    if (info && info.owner.equals(expectedOwner)) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Fast ER confirmation: races persistent WS `onSignature` against status polling every `pollMs`.
 *  The private TEE never sends signature notifications (only slots), so there polling is all there is: poll fast. */
export async function confirmErFast(erConn: Connection, sig: string, timeoutMs = 20_000, pollMs = 100): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let done = false;
    let subId: number | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      if (subId !== null) erConn.removeSignatureListener(subId).catch(() => {});
      if (pollTimer) clearInterval(pollTimer);
      clearTimeout(timeout);
      if (err) reject(err);
      else resolve();
    };
    const timeout = setTimeout(() => finish(new Error("ER confirmation timed out")), timeoutMs);

    try {
      subId = erConn.onSignature(
        sig,
        (res) => {
          if (res.err) finish(new Error(`ER transaction failed: ${JSON.stringify(res.err)}`));
          else finish();
        },
        "confirmed",
      );
    } catch {
      // Fallback purely to fast polling if WS is unavailable
    }

    const poll = async () => {
      if (done) return;
      try {
        const s = (await erConn.getSignatureStatuses([sig])).value[0];
        if (s?.err) return finish(new Error(`ER transaction failed: ${JSON.stringify(s.err)}`));
        if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return finish();
      } catch { /* ignore transient poll hiccup */ }
    };
    pollTimer = setInterval(() => { void poll(); }, pollMs);
    void poll();
  });
}

/** Program errors that mean "the price was too old when the trade ran" (StalePrice 6001). */
const STALE_PRICE_CODES = new Set([6001]);

/** Whether a failed rollup send is worth one more try, and why: "price" (the program saw a stale price; wait
 *  for a fresh one), "blockhash" (the cached blockhash expired; fetch a new one), or null (anything else,
 *  including a confirmation timeout, where the first transaction may still land). */
export function erRetryReason(e: unknown, priced: boolean): "price" | "blockhash" | null {
  const text = e instanceof Error ? e.message : String(e);
  if (/timed out/i.test(text)) return null;
  if (/blockhash not found|BlockhashNotFound|block height exceeded/i.test(text)) return "blockhash";
  if (!priced) return null;
  const custom = /"Custom":(\d+)/.exec(text);
  if ((custom && STALE_PRICE_CODES.has(Number(custom[1]))) || /StalePrice/.test(text)) return "price";
  return null;
}

const warmSockets = new Map<Connection, { users: number; stop: () => void }>();
/** Holds one quiet subscription (the System Program account never changes) so the connection's websocket stays
 *  open between trades. web3.js closes an idle socket after 500 ms, and reopening it costs several round trips. */
export function keepErSocketWarm(conn: Connection): () => void {
  let w = warmSockets.get(conn);
  if (!w) {
    let id: number | null = null;
    try { id = conn.onAccountChange(new PublicKey("11111111111111111111111111111111"), () => {}, { commitment: "confirmed" }); } catch { /* no websocket: polling still confirms */ }
    w = { users: 0, stop: () => { if (id !== null) conn.removeAccountChangeListener(id).catch(() => {}); } };
    warmSockets.set(conn, w);
  }
  w.users++;
  const entry = w;
  return () => {
    if (--entry.users > 0) return;
    entry.stop();
    warmSockets.delete(conn);
  };
}

/** Removes positions whose slot a later, direct read found empty (the rollup's position list can lag a close).
 *  Returns the addresses it removed. */
export function dropClosedSlots<P>(positions: Map<string, P>, emptySlots: readonly string[]): string[] {
  const gone = emptySlots.filter((a) => positions.has(a));
  for (const a of gone) positions.delete(a);
  return gone;
}

/** A rollup close that failed because the position is no longer there: an emptied slot has no market, so the
 *  program's `has_one = market` check fails (Anchor ConstraintHasOne, 2001). */
export function isAlreadyClosed(e: unknown): boolean {
  const text = e instanceof Error ? e.message : String(e);
  return /"Custom":2001\b/.test(text) || /ConstraintHasOne/.test(text);
}

/** Removes positions closed in this tab (same address and open time) until their entry expires; a slot reopened
 *  later has a new open time and stays. Expired entries are dropped. Returns the addresses it removed. */
export function hideRecentlyClosed<P extends { openedAt: number }>(positions: Map<string, P>, closed: Map<string, { openedAt: number; until: number }>, now = Date.now()): string[] {
  const gone: string[] = [];
  for (const [a, c] of closed) {
    if (c.until < now) { closed.delete(a); continue; }
    if (positions.get(a)?.openedAt === c.openedAt) { positions.delete(a); gone.push(a); }
  }
  return gone;
}

/** Adds a sent signature, keeping the newest `max`. */
export function rememberSig(sent: Set<string>, sig: string, max = 200) {
  sent.add(sig);
  if (sent.size > max) sent.delete(sent.values().next().value!);
}

export type ErBlockhash = { blockhash: string; lastValidBlockHeight: number };
export type ErSendResult = { sig: string; retried: boolean; tReady: number; tSigned: number; tSent: number };

/** Sends one rollup transaction and waits for it, with the two recoveries the app relies on:
 *  - a signature never repeats: if `sign` produces one already in `sent` (same instructions inside one blockhash),
 *    a new blockhash is fetched and it is signed again, since the rollup would drop the copy and the old
 *    confirmation would be read as this one;
 *  - one resend: after a stale price (wait with `waitFresh` first) or an expired blockhash; never after a timeout.
 *  Confirmation is subscribed before the send (`confirmErFast`), polling every `pollMs`. */
export async function sendErTransaction(o: {
  conn: Connection;
  sign: (bh: ErBlockhash) => Promise<Transaction>;
  blockhash: (force: boolean) => Promise<ErBlockhash>;
  sent: Set<string>;
  priced: boolean;
  waitFresh: () => Promise<unknown>;
  pollMs?: number;
  timeoutMs?: number;
}): Promise<ErSendResult> {
  let latest = await o.blockhash(false), retried = false;
  let tReady = performance.now(), tSigned = tReady, tSent = tReady;
  for (;;) {
    try {
      let signed = await o.sign(latest);
      for (let n = 0; o.sent.has(bs58.encode(signed.signature!)); n++) {
        if (n >= 3) throw new Error("Could not get a new rollup blockhash. Please try again.");
        if (n) await new Promise((r) => setTimeout(r, 100));
        latest = await o.blockhash(true);
        signed = await o.sign(latest);
      }
      tSigned = performance.now();
      const sig = bs58.encode(signed.signature!);
      rememberSig(o.sent, sig);
      // Listen before sending: the rollup confirms in ~10 ms, so the answer can arrive with the send reply.
      const confirmed = confirmErFast(o.conn, sig, o.timeoutMs ?? 20_000, o.pollMs ?? 100);
      confirmed.catch(() => {});
      await o.conn.sendRawTransaction(signed.serialize(), { skipPreflight: true, maxRetries: 2 });
      tSent = performance.now();
      await confirmed;
      return { sig, retried, tReady, tSigned, tSent };
    } catch (e) {
      const why = erRetryReason(e, o.priced);
      if (retried || !why) throw e;
      retried = true;
      if (why === "price") await o.waitFresh();
      latest = await o.blockhash(true);
      tReady = performance.now();
    }
  }
}
