/** Standalone server-side MagicBlock ER WebSocket listener that ingests ER program txs into notifications.
 *  Usage: pnpm tsx scripts/er-listener.ts
 *  Uses only public MagicBlock ER WS (no Helius key or secret in client code). */
import { Connection } from "@solana/web3.js";
import { ER_RPC_URL, ER_WS_URL } from "../lib/er";
import { PROGRAM_ID } from "../lib/perp";

const APP_URL = process.env.APP_URL || "https://stalkit.vercel.app";
const erConn = new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
const seen = new Set<string>();

console.log(`Listening for Stalkit (${PROGRAM_ID.toBase58()}) logs on ${ER_WS_URL} -> ${APP_URL}/api/er/notify`);

erConn.onLogs(
  PROGRAM_ID,
  async (logs) => {
    if (logs.err || seen.has(logs.signature)) return;
    seen.add(logs.signature);
    try {
      const r = await fetch(`${APP_URL}/api/er/notify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sig: logs.signature }),
      });
      const j = await r.json().catch(() => ({}));
      console.log(`ER tx ${logs.signature.slice(0, 12)}… -> notify status=${r.status} added=${j.added ?? 0}`);
    } catch (e) {
      console.error("ER notify error:", e instanceof Error ? e.message : String(e));
    }
  },
  "confirmed",
);
