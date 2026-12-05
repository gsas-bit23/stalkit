import { ComputeBudgetProgram, type Connection, type TransactionInstruction } from "@solana/web3.js";

const MIN = 10, MAX = 200_000; // microlamports per compute unit
let estimates = true;

async function rpc(c: Connection, method: string, params: unknown[]) {
  const r = await fetch(c.rpcEndpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(String(j.error.code));
  return j.result;
}

/** Priority fee for a transaction writing to these accounts. Never blocks a transaction.
 *  Helius' getPriorityFeeEstimate is mainnet-only today, so on devnet this ends up using recent fees. */
export async function priorityFee(c: Connection, ixs: TransactionInstruction[]): Promise<TransactionInstruction> {
  const accounts = [...new Set(ixs.flatMap((i) => i.keys.filter((k) => k.isWritable).map((k) => k.pubkey.toBase58())))].slice(0, 64);
  let fee = MIN;
  try {
    if (estimates) {
      fee = await rpc(c, "getPriorityFeeEstimate", [{ accountKeys: accounts, options: { priorityLevel: "Medium" } }]).then((r) => r.priorityFeeEstimate);
    } else throw new Error();
  } catch {
    estimates = false;
    const recent: { prioritizationFee: number }[] = await rpc(c, "getRecentPrioritizationFees", [accounts]).catch(() => []);
    fee = recent.map((r) => r.prioritizationFee).sort((a, b) => a - b)[Math.floor(recent.length * 0.75)] ?? MIN;
  }
  return ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.round(Math.min(MAX, Math.max(MIN, fee || MIN))) });
}
