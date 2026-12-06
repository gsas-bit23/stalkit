"use client";
/** Single source of truth for "does MagicBlock have a live price for this market right now?".
 *  Markets without a Lazer feed (and any Lazer feed MagicBlock does not publish) read a cloned Solana Pyth
 *  account inside the rollup, which devnet does not keep fresh, so they trade in Solana · Standard only.
 *  Checked on the public Fast ER every 15 s; the Private TEE gets the same MagicBlock oracle accounts.
 *  The markets table, the mode selector and the ticket's submit guard all read this one map. */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getErConnection } from "@/lib/er";
import { feedStatus } from "@/lib/price-feeds";
import type { Market } from "@/lib/perp";

export type ErFeeds = Record<string, boolean | null>;
const Ctx = createContext<ErFeeds>({});
const POLL_MS = 15_000;

export function ErFeedsProvider({ markets, children }: { markets: readonly Market[]; children: ReactNode }) {
  const [feeds, setFeeds] = useState<ErFeeds>({});
  useEffect(() => {
    let live = true;
    const conn = getErConnection();
    const check = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const out = await Promise.all(markets.map((m) => feedStatus(conn, m, "er").then((s) => s.ok).catch(() => false)));
      if (!live) return;
      setFeeds(Object.fromEntries(markets.map((m, i) => [m.address, out[i]])));
    };
    void check();
    const t = setInterval(check, POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [markets]);
  return <Ctx.Provider value={feeds}>{children}</Ctx.Provider>;
}

export const useErFeeds = () => useContext(Ctx);
/** null while the first check is in flight. */
export const useErPriceOk = (m: Pick<Market, "address">) => useContext(Ctx)[m.address] ?? null;
