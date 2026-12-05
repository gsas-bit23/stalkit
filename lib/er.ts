import { Connection, PublicKey } from "@solana/web3.js";

/** MagicBlock Devnet Asia Ephemeral Rollup (verified in magicblock-spike.md). No API key required. */
export const ER_RPC_URL = "https://devnet-as.magicblock.app";
export const ER_WS_URL = "wss://devnet-as.magicblock.app";
export const ER_VALIDATOR = new PublicKey("MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT_ID = new PublicKey("MagicContext1111111111111111111111111111111");

/** Reusable pre-allocated Position PDA slot IDs delegated once when starting a Fast Mode (ER) session. */
export const ER_SLOT_IDS = [1_000_000, 1_000_001, 1_000_002, 1_000_003, 1_000_004, 1_000_005] as const;

export const erExplorerTx = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(ER_RPC_URL)}`;

let _erConn: Connection | null = null;
export function getErConnection(): Connection {
  if (!_erConn) {
    _erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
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

/** Fast ER confirmation: races persistent WS `onSignature` against 100 ms status polling. */
export async function confirmErFast(erConn: Connection, sig: string, timeoutMs = 20_000): Promise<void> {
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
    pollTimer = setInterval(() => { void poll(); }, 100);
    void poll();
  });
}
