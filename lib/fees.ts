import { ComputeBudgetProgram, type TransactionInstruction } from "@solana/web3.js";

/** Microlamports per compute unit. Mainnet's fee market is only a hint for devnet, so it is kept inside this range:
 *  at least 1,000, so a transaction is never in the bottom tier, and at most 50,000, which costs 0.00007 SOL
 *  for the largest possible transaction (1.4M compute units). Mainnet peaks are hundreds of times higher. */
export const MIN_FEE = 1_000, MAX_FEE = 50_000;
export const clampFee = (n: unknown) => Math.round(Math.min(MAX_FEE, Math.max(MIN_FEE, Number(n) || 0)));

/** Priority fee for a devnet transaction. Never blocks it: without an answer the minimum is used. */
export async function priorityFee(base = ""): Promise<TransactionInstruction> {
  const hint = await fetch(`${base}/api/fee`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.json()).catch(() => null);
  return ComputeBudgetProgram.setComputeUnitPrice({ microLamports: clampFee(hint?.mainnet) });
}
