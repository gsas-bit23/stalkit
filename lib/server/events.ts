import "server-only";
import { BorshInstructionCoder } from "@coral-xyz/anchor";
import { Connection, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { getProgram, MARKETS, PROGRAM_ID, traderPda, type PerpProgram } from "../perp";
import { ER_RPC_URL } from "../er";
import { sql } from "./db";
import { serverRpcUrl } from "./rpc";

type Ix = { programIdIndex: number; accounts: number[]; data: string };
/** The shape of both a Helius raw webhook item and a getTransactionsForAddress row (encoding "json"). */
export type RawTx = {
  blockTime?: number | null;
  transaction: { signatures: string[]; message: { accountKeys: string[]; instructions: Ix[] } };
  meta: { err: unknown; innerInstructions?: { index: number; instructions: Ix[] }[] | null; loadedAddresses?: { writable: string[]; readonly: string[] } | null } | null;
};
export type ProgramEvent = {
  /** Unique per instruction, so a repeated webhook delivery can be recognised. */
  key: string; sig: string; time: number; name: string;
  args: Record<string, unknown>; accounts: Record<string, string>;
};

const idl = getProgram(new Connection("http://localhost")).idl; // camelCase names; never connects
const coder = new BorshInstructionCoder(idl);
const connect = (source: "l1" | "er" = "l1") =>
  getProgram(new Connection(source === "er" ? ER_RPC_URL : serverRpcUrl(), "confirmed"));

/** Every instruction of our program in a successful transaction, including ones made through other programs. */
export function decode(tx: RawTx): ProgramEvent[] {
  if (!tx.meta || tx.meta.err) return [];
  const { message, signatures: [sig] } = tx.transaction;
  const keys = [...message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])];
  const all = message.instructions.flatMap((ix, i) => [ix, ...(tx.meta!.innerInstructions ?? []).filter((x) => x.index === i).flatMap((x) => x.instructions)]);
  return all.flatMap((ix, i) => {
    if (keys[ix.programIdIndex] !== PROGRAM_ID.toBase58()) return [];
    const d = coder.decode(ix.data, "base58");
    const def = d && idl.instructions.find((x) => x.name === d.name);
    if (!def) return [];
    const accounts = Object.fromEntries(def.accounts.map((a, n) => [a.name, keys[ix.accounts[n]]]));
    return [{ key: `${sig}:${i}`, sig, time: tx.blockTime ?? 0, name: d.name, args: d.data as Record<string, unknown>, accounts }];
  });
}

const symbol = (e: ProgramEvent) => MARKETS.find((m) => m.address === e.accounts.market)?.symbol ?? (e.accounts.market ? "PRIVTEST" : null);

// ------------------------------------------------------------- notifications (webhook)

type Row = { recipient: string; kind: string; actor: string; payload: { key: string; sig: string; symbol: string | null } };

async function toRows(e: ProgramEvent, program: PerpProgram, fallbackProgram?: PerpProgram): Promise<Row[]> {
  const row = (recipient: string, kind: string, actor: string): Row => ({ recipient, kind, actor, payload: { key: e.key, sig: e.sig, symbol: symbol(e) } });
  const trader = async (address: string) => {
    const k = new PublicKey(address);
    try { return await program.account.trader.fetch(k); } catch {
      if (fallbackProgram) return await fallbackProgram.account.trader.fetch(k);
      throw new Error("trader not found");
    }
  };
  const a = e.accounts;
  switch (e.name) {
    case "openPosition":
    case "agentOpenPosition":
    case "erOpenPosition":
      return [row(a.owner, "position_opened", a.owner)];
    case "liquidate":
      return [row(a.owner, "liquidated", a.liquidator)];
    case "proposeTransfer": {
      const to = String(e.args.newOwner);
      // The program hands a position to the registered backup at once; anyone else has to accept it.
      const instant = (await trader(a.trader)).backup.toBase58() === to;
      return [row(to, instant ? "position_received" : "transfer_proposed", a.owner), row(a.owner, instant ? "position_sent" : "transfer_started", to)];
    }
    case "rescueToBackup": {
      const [victim, backup] = (await Promise.all([trader(a.trader), trader(a.backupTrader)])).map((t) => t.wallet.toBase58());
      return [row(victim, "rescued", backup), row(backup, "rescue_received", victim)];
    }
    case "rescueInEr": {
      const t = await trader(a.trader);
      const victim = t.wallet.toBase58();
      const backup = t.backup.toBase58();
      return [row(victim, "rescued", backup), row(backup, "rescue_received", victim)];
    }
    default:
      return [];
  }
}

/** Safe to run twice on the same transaction: a notification that already exists is not added again. */
export async function notifyFromChain(tx: RawTx, opts?: { source?: "l1" | "er" }) {
  const source = opts?.source ?? "l1";
  const program = connect(source);
  const fallback = source === "er" ? connect("l1") : undefined;
  const rows = (await Promise.all(decode(tx).map((e) => toRows(e, program, fallback)))).flat();
  if (!rows.length) return 0;
  const added = await sql(
    `insert into notifications(recipient, kind, actor, payload)
     select r->>'recipient', r->>'kind', r->>'actor', r->'payload' from jsonb_array_elements($1->'rows') r
     where not exists (select 1 from notifications n where n.recipient = r->>'recipient' and n.kind = r->>'kind' and n.payload->>'key' = r->'payload'->>'key')
     returning id`, { rows });
  return added.length;
}

/** Fetches a single confirmed transaction from the MagicBlock ER RPC and records any notifications. */
export async function notifyFromErSig(sig: string): Promise<number> {
  const erConn = new Connection(ER_RPC_URL, "confirmed");
  const tx = await erConn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx || !tx.meta || tx.meta.err) return 0;
  const msg = tx.transaction.message;
  const staticKeys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
  const accountKeys = staticKeys.staticAccountKeys.map((k) => k.toBase58());
  const raw: RawTx = {
    blockTime: tx.blockTime,
    transaction: {
      signatures: tx.transaction.signatures,
      message: {
        accountKeys,
        instructions: msg.compiledInstructions.map((ix) => ({
          programIdIndex: ix.programIdIndex,
          accounts: ix.accountKeyIndexes,
          data: typeof ix.data === "string" ? ix.data : bs58.encode(ix.data),
        })),
      },
    },
    meta: {
      err: tx.meta.err,
      loadedAddresses: tx.meta.loadedAddresses
        ? {
            writable: tx.meta.loadedAddresses.writable.map((k) => k.toBase58()),
            readonly: tx.meta.loadedAddresses.readonly.map((k) => k.toBase58()),
          }
        : null,
      innerInstructions: tx.meta.innerInstructions?.map((g) => ({
        index: g.index,
        instructions: g.instructions.map((ix) => ({
          programIdIndex: ix.programIdIndex,
          accounts: ix.accounts,
          data: ix.data,
        })),
      })) ?? null,
    },
  };
  return notifyFromChain(raw, { source: "er" });
}

let lastErSyncAt = 0;
const seenErSigs = new Set<string>();

/** Server-side ER poller: pulls recent confirmed ER signatures for our program and records notifications. */
export async function syncRecentErNotifications(limit = 12, force = false): Promise<number> {
  const nowMs = Date.now();
  if (!force && nowMs - lastErSyncAt < 8_000) return 0;
  lastErSyncAt = nowMs;
  try {
    const erConn = new Connection(ER_RPC_URL, "confirmed");
    const sigs = await erConn.getSignaturesForAddress(PROGRAM_ID, { limit }, "confirmed");
    let added = 0;
    for (const s of sigs) {
      if (s.err || seenErSigs.has(s.signature)) continue;
      seenErSigs.add(s.signature);
      if (seenErSigs.size > 500) {
        const first = seenErSigs.values().next().value;
        if (first) seenErSigs.delete(first);
      }
      added += await notifyFromErSig(s.signature).catch(() => 0);
    }
    return added;
  } catch {
    return 0;
  }
}

// ------------------------------------------------------------- activity feed (profiles)

export type Activity = { key: string; sig: string; time: number; text: string; wallet?: string; /** happened in the public MagicBlock Fast ER */ er?: boolean };

/** What happened, from the point of view of `wallet`. Backup and withdrawal settings are left out on purpose. */
export function describe(e: ProgramEvent, wallet: string): Activity | null {
  const s = symbol(e), a = e.accounts, own = traderPda(new PublicKey(wallet)).toBase58();
  const item = (text: string, other?: string): Activity => ({ key: e.key, sig: e.sig, time: e.time, text, wallet: other });
  const usd = () => `${(Number(e.args.amount) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} mUSDC`;
  switch (e.name) {
    case "openPosition":
    case "agentOpenPosition":
    case "erOpenPosition": return item(`Opened a ${e.args.isLong ? "long" : "short"} of ${Number(e.args.size) / 1e9} ${s}`);
    case "closePosition":
    case "agentClosePosition":
    case "erClosePosition": return item(`Closed a ${s} position`);
    case "liquidate": return a.trader === own ? item(`${s} position was liquidated by`, a.liquidator) : item(`Liquidated a ${s} position of`, a.owner);
    case "proposeTransfer": return item(`Started a ${s} position transfer to`, String(e.args.newOwner)); // may still be declined
    case "cancelTransfer": return item("A position transfer was cancelled");
    case "acceptTransfer": return item(`Accepted a ${s} position`);
    case "rescueToBackup":
    case "rescueInEr": return item(a.trader === own ? "Moved funds to the backup wallet" : "Received funds as a backup wallet");
    case "deposit": return item(`Deposited ${usd()}`);
    case "withdraw": return item(`Withdrew ${usd()}`);
    default: return null;
  }
}
