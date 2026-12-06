import { ComputeBudgetProgram, type TransactionInstruction } from "@solana/web3.js";

/** Microlamports per compute unit. Mainnet's fee market is only a hint for devnet, so it is kept inside this range:
 *  at least 1,000, so a transaction is never in the bottom tier, and at most 50,000, which costs 0.00007 SOL
 *  for the largest possible transaction (1.4M compute units). Mainnet peaks are hundreds of times higher. */
export const MIN_FEE = 1_000, MAX_FEE = 50_000;
export const clampFee = (n: unknown) => Math.round(Math.min(MAX_FEE, Math.max(MIN_FEE, Number(n) || 0)));

const FEE_CACHE_MS = 20_000;
let cachedFee: { microLamports: number; at: number } | null = null;

/** Synchronous access to the prefetched priority fee instruction, if still fresh. */
export function getCachedPriorityFee(): TransactionInstruction | null {
  if (!cachedFee || Date.now() - cachedFee.at > FEE_CACHE_MS) return null;
  return ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cachedFee.microLamports });
}

/** Background prefetch so pressing Trade needs no extra /api/fee round trip. */
export async function prefetchPriorityFee(base = "", signal?: AbortSignal): Promise<number> {
  const timeout = AbortSignal.timeout(3_000);
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  const hint = await fetch(`${base}/api/fee`, { signal: signal && any ? any([signal, timeout]) : signal ?? timeout }).then((r) => r.json()).catch(() => null);
  const microLamports = clampFee(hint?.mainnet);
  cachedFee = { microLamports, at: Date.now() };
  return microLamports;
}

/** Priority fee for a devnet transaction. Uses the prefetched cache when fresh; never blocks on failure. */
export async function priorityFee(base = ""): Promise<TransactionInstruction> {
  const hit = getCachedPriorityFee();
  if (hit) return hit;
  return ComputeBudgetProgram.setComputeUnitPrice({ microLamports: await prefetchPriorityFee(base) });
}
