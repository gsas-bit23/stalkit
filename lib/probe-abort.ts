/**
 * One shared AbortController for background polling (price prefetch, fee hint, ER/RPC health + blockhash probes).
 * `abortProbes()` cancels everything in flight and arms a fresh controller, so leaving the app (provider unmount,
 * `pagehide`) never leaves dangling probes that surface as failed requests. Callers already swallow errors.
 */
let ctl = new AbortController();

export const probeSignal = (): AbortSignal => ctl.signal;

export function abortProbes(): void {
  ctl.abort();
  ctl = new AbortController();
}

/** Combines a caller's signal with the shared probe signal (falls back to the probe signal alone). */
export function withProbeSignal(signal?: AbortSignal | null): AbortSignal {
  const probe = ctl.signal;
  if (!signal) return probe;
  const any = (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any;
  return any ? any([signal, probe]) : signal;
}

/** `fetch` that is cancelled by `abortProbes()`; drop-in for web3.js `Connection` `fetch` config. */
export const probeFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: withProbeSignal(init?.signal) });
