/** Maps Stalkit's social visibility setting onto the on-chain member list of private positions.
 *  The TEE cannot show an account to "everyone", so "public" means: your chosen viewers plus your
 *  followers, up to MAX_VIEWERS. Owner, backup, keeper and session key are always members (set on chain). */
import { MAX_VIEWERS } from "./program";

export type Visibility = "public" | "followers" | "following" | "private";
export type Audience = { followers: string[]; following: string[] };

export function viewersFor(visibility: Visibility, audience: Audience, manual: string[], self: string): string[] {
  const base = visibility === "private" ? [] : visibility === "following" ? audience.following : audience.followers;
  const pool = visibility === "private" ? [] : [...manual, ...base];
  const out: string[] = [];
  for (const w of pool) if (w && w !== self && !out.includes(w) && out.length < MAX_VIEWERS) out.push(w);
  return out;
}

export const VISIBILITY_ON_CHAIN: Record<Visibility, string> = {
  public: `Your chosen viewers, then your followers (max ${MAX_VIEWERS}). A private rollup cannot show a position to everyone.`,
  followers: `Your chosen viewers, then your followers (max ${MAX_VIEWERS}).`,
  following: `Your chosen viewers, then people you follow (max ${MAX_VIEWERS}).`,
  private: "Nobody but you, your backup wallet and the liquidation keeper.",
};

const KEY = "stalkit-private-viewers:";
export function loadManualViewers(wallet: string): string[] {
  if (typeof localStorage === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(KEY + wallet) ?? "[]"); } catch { return []; }
}
export function saveManualViewers(wallet: string, list: string[]) {
  localStorage.setItem(KEY + wallet, JSON.stringify(list.slice(0, MAX_VIEWERS)));
}
