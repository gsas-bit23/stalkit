import "server-only";
import { sql } from "./db";

/** Who the signed-in wallet's private positions may be revealed to, per its visibility setting. Only wallet
 *  addresses that the app already stores; no TEE token or position data ever reaches the server. */
export async function audience(wallet: string) {
  const [followers, following, profile] = await Promise.all([
    sql<{ w: string }>("select follower as w from follows where followee = $1->>'w' order by created_at desc limit 50", { w: wallet }),
    sql<{ w: string }>("select followee as w from follows where follower = $1->>'w' order by created_at desc limit 50", { w: wallet }),
    sql<{ visibility: string }>("select visibility from profiles where wallet = $1->>'w'", { w: wallet }),
  ]);
  return { visibility: profile[0]?.visibility ?? "public", followers: followers.map((r) => r.w), following: following.map((r) => r.w) };
}
