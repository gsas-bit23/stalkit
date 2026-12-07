import "server-only";
import type { Signed } from "../auth-message";
import { ApiError, isWallet, issueSession } from "./auth";
import { db } from "./db";
import { readMainnet } from "./mainnet";
import { readActivity, readPortfolio } from "./portfolio";

export type Visibility = "public" | "followers" | "following" | "private";
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: Visibility };

const ensureProfile = (wallet: string) => db("ensure_profile", { w: wallet });
const getProfile = (wallet: string) => db<Profile | null>("profile", { w: wallet });

async function relation(viewer: string, owner: string) {
  const r = await db<{ viewer_follows: boolean; owner_follows: boolean }>("relation", { v: viewer, o: owner });
  return { viewerFollows: r.viewer_follows, ownerFollows: r.owner_follows };
}

export function canView(visibility: Visibility, rel: { viewerFollows: boolean; ownerFollows: boolean }) {
  if (visibility === "public") return true;
  if (visibility === "followers") return rel.viewerFollows;
  if (visibility === "following") return rel.ownerFollows;
  return false;
}

const orNull = <T,>(p: Promise<T>) => p.catch(() => null);

async function viewProfile(viewer: string, owner: string, message: string, signature: string) {
  const profile = await getProfile(owner);
  const rel = await relation(viewer, owner);
  const self = viewer === owner;
  // Wallets that never signed up have made no privacy choice; they get the default (public).
  const allowed = self || canView(profile?.visibility ?? "public", rel);
  // Kept as proof when allowed; the owner is told either way.
  if (!self) await db("record_view", { viewer, owner, allowed, message, signature });
  const base = { wallet: owner, allowed, self, ...rel };
  if (!allowed) return { ...base, visibility: profile!.visibility };
  // A flaky RPC should not hide the profile itself.
  const [portfolio, activity, mainnet] = await Promise.all([orNull(readPortfolio(owner)), orNull(readActivity(owner)), readMainnet(owner)]);
  return { ...base, visibility: profile?.visibility ?? "public", display_name: profile?.display_name ?? null, bio: profile?.bio ?? null, portfolio, activity, mainnet };
}

function parseData(data: string): Record<string, unknown> {
  try { return JSON.parse(data) ?? {}; } catch { throw new ApiError(400, "Malformed data"); }
}
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function runAction(s: Signed & { wallet: string; message: string; signature: string }) {
  const { wallet, target } = s;
  const other = () => {
    if (!isWallet(target)) throw new ApiError(400, "Invalid wallet address");
    if (target === wallet) throw new ApiError(400, "That is your own wallet");
    return target;
  };
  await ensureProfile(wallet);

  switch (s.action) {
    case "sign_in":
      return { session: issueSession(wallet) };
    case "view_profile":
      if (!isWallet(target)) throw new ApiError(400, "Invalid wallet address");
      return viewProfile(wallet, target, s.message, s.signature);
    case "update_profile": {
      const d = parseData(s.data);
      if (!["public", "followers", "following", "private"].includes(d.visibility as string)) throw new ApiError(400, "Invalid visibility");
      const profile = await db<Profile>("update_profile", { w: wallet, n: text(d.display_name, 40), b: text(d.bio, 280), v: d.visibility });
      return { profile };
    }
    case "follow": {
      await db("follow", { a: wallet, b: other() }); // notifies only on a new follow
      return { following: true };
    }
    case "unfollow":
      await db("unfollow", { a: wallet, b: other() });
      return { following: false };
    case "send_message": {
      const body = text(parseData(s.data).body, 2000);
      if (!body) throw new ApiError(400, "Message is empty");
      // Null when this wallet sent 20 messages in the last minute. Notifies the recipient otherwise.
      const message = await db("send_message", { a: wallet, b: other(), m: body });
      if (!message) throw new ApiError(429, "Too many messages, try again in a minute");
      return { message };
    }
    default:
      throw new ApiError(400, "Unknown action");
  }
}

// ------------------------------------------------------------- session reads (own data only)

export const inbox = (wallet: string) =>
  db<{ notifications: unknown[]; threads: unknown[]; me: Profile | null }>("inbox", { w: wallet });
/** Ids of the notifications it marked read. */
export const markRead = (wallet: string) => db<number[]>("mark_read", { w: wallet });

/** The last 100 messages with `peer`, oldest first. */
export const thread = (wallet: string, peer: string) => db<unknown[]>("thread", { w: wallet, p: peer });

/** Directory. Private profiles are never listed; bios only show for public ones. */
export const people = (me: string, q: string) => db<unknown[]>("people", { me, q });
