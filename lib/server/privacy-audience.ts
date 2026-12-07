import "server-only";
import { db } from "./db";

/** Who the signed-in wallet's private positions may be revealed to, per its visibility setting. Only wallet
 *  addresses that the app already stores; no TEE token or position data ever reaches the server. */
export const audience = (wallet: string) =>
  db<{ visibility: string; followers: string[]; following: string[] }>("audience", { w: wallet });
