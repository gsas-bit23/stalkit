import "server-only";
import type { Signed } from "../auth-message";
import { ApiError, isWallet, issueSession } from "./auth";
import { sql } from "./db";
import { readMainnet } from "./mainnet";
import { readActivity, readPortfolio } from "./portfolio";

export type Visibility = "public" | "followers" | "following" | "private";
export type Profile = { wallet: string; display_name: string | null; bio: string | null; visibility: Visibility };

const ensureProfile = (wallet: string) => sql("insert into profiles(wallet) values ($1->>'w') on conflict do nothing returning wallet", { w: wallet });
const notify = (recipient: string, kind: string, actor: string, payload: object = {}) =>
  sql("insert into notifications(recipient, kind, actor, payload) values ($1->>'r', $1->>'k', $1->>'a', $1->'p') returning id", { r: recipient, k: kind, a: actor, p: payload });

async function relation(viewer: string, owner: string) {
  const rows = await sql<{ follower: string }>(
    "select follower from follows where (follower = $1->>'v' and followee = $1->>'o') or (follower = $1->>'o' and followee = $1->>'v')",
    { v: viewer, o: owner });
  return { viewerFollows: rows.some((r) => r.follower === viewer), ownerFollows: rows.some((r) => r.follower === owner) };
}

export function canView(visibility: Visibility, rel: { viewerFollows: boolean; ownerFollows: boolean }) {
  if (visibility === "public") return true;
  if (visibility === "followers") return rel.viewerFollows;
  if (visibility === "following") return rel.ownerFollows;
  return false;
}

const orNull = <T,>(p: Promise<T>) => p.catch(() => null);

async function viewProfile(viewer: string, owner: string, message: string, signature: string) {
  const [profile] = await sql<Profile>("select wallet, display_name, bio, visibility from profiles where wallet = $1->>'w'", { w: owner });
  const rel = await relation(viewer, owner);
  const self = viewer === owner;
  // Wallets that never signed up have made no privacy choice; they get the default (public).
  const allowed = self || canView(profile?.visibility ?? "public", rel);
  if (!self) {
    if (allowed) await sql("insert into profile_views(viewer, viewed, message, signature) values ($1->>'a', $1->>'b', $1->>'m', $1->>'s') returning id", { a: viewer, b: owner, m: message, s: signature });
    await notify(owner, allowed ? "profile_view" : "profile_view_blocked", viewer);
  }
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
      const [profile] = await sql<Profile>(
        "update profiles set display_name = nullif($1->>'n',''), bio = nullif($1->>'b',''), visibility = $1->>'v', updated_at = now() where wallet = $1->>'w' returning wallet, display_name, bio, visibility",
        { w: wallet, n: text(d.display_name, 40), b: text(d.bio, 280), v: d.visibility });
      return { profile };
    }
    case "follow": {
      const added = await sql("insert into follows(follower, followee) values ($1->>'a', $1->>'b') on conflict do nothing returning follower", { a: wallet, b: other() });
      if (added.length) await notify(target, "follow", wallet);
      return { following: true };
    }
    case "unfollow":
      await sql("delete from follows where follower = $1->>'a' and followee = $1->>'b' returning follower", { a: wallet, b: other() });
      return { following: false };
    case "send_message": {
      const body = text(parseData(s.data).body, 2000);
      if (!body) throw new ApiError(400, "Message is empty");
      const [message] = await sql("insert into messages(sender, recipient, body) values ($1->>'a', $1->>'b', $1->>'m') returning id, sender, recipient, body, created_at", { a: wallet, b: other(), m: body });
      await notify(target, "message", wallet);
      return { message };
    }
    default:
      throw new ApiError(400, "Unknown action");
  }
}

// ------------------------------------------------------------- session reads (own data only)

export async function inbox(wallet: string) {
  const [notifications, threads, me] = await Promise.all([
    sql("select id, kind, actor, payload, read, created_at from notifications where recipient = $1->>'w' order by id desc limit 50", { w: wallet }),
    sql(`select distinct on (peer) peer, body, sender, created_at from (
           select case when sender = $1->>'w' then recipient else sender end as peer, * from messages
           where sender = $1->>'w' or recipient = $1->>'w') m order by peer, id desc`, { w: wallet }),
    sql<Profile>("select wallet, display_name, bio, visibility from profiles where wallet = $1->>'w'", { w: wallet }),
  ]);
  return { notifications, threads, me: me[0] ?? null };
}
export const markRead = (wallet: string) =>
  sql("update notifications set read = true where recipient = $1->>'w' and not read returning id", { w: wallet });

export const thread = (wallet: string, peer: string) =>
  sql(`select * from (select id, sender, recipient, body, created_at from messages
        where (sender = $1->>'w' and recipient = $1->>'p') or (sender = $1->>'p' and recipient = $1->>'w')
        order by id desc limit 100) m order by id`, { w: wallet, p: peer });

/** Directory. Private profiles are never listed; bios only show for public ones. */
export const people = (me: string, q: string) =>
  sql(`select p.wallet, p.display_name, p.visibility, case when p.visibility = 'public' then p.bio end as bio,
         exists(select 1 from follows f where f.follower = $1->>'me' and f.followee = p.wallet) as following,
         exists(select 1 from follows f where f.follower = p.wallet and f.followee = $1->>'me') as follows_me
       from profiles p where p.visibility <> 'private' and p.wallet <> $1->>'me'
         and ($1->>'q' = '' or p.wallet = $1->>'q' or strpos(lower(p.display_name), lower($1->>'q')) > 0)
       order by p.updated_at desc limit 50`, { me, q });
