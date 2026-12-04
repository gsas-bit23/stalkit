/** The human-readable text a wallet signs. Shared by client (build) and server (parse). */
import { APP_NAME } from "./config";

export type Action = "sign_in" | "view_profile" | "update_profile" | "follow" | "unfollow" | "send_message";
export type Signed = { action: Action; target: string; data: string; domain: string; time: number; nonce: string };

export function buildMessage(s: Signed): string {
  return [
    `${APP_NAME}: gasless signature request`,
    "This is free, sends no transaction and cannot move funds.",
    "",
    `Action: ${s.action}`,
    `Target: ${s.target}`,
    `Data: ${s.data}`,
    `Domain: ${s.domain}`,
    `Time: ${new Date(s.time).toISOString()}`,
    `Nonce: ${s.nonce}`,
  ].join("\n");
}

export function parseMessage(text: string): Signed | null {
  const field = (k: string) => text.match(new RegExp(`^${k}: (.*)$`, "m"))?.[1] ?? "";
  const s = {
    action: field("Action") as Action, target: field("Target"), data: field("Data"),
    domain: field("Domain"), time: Date.parse(field("Time")), nonce: field("Nonce"),
  };
  // Round-trip check: anything that isn't exactly the canonical text is rejected.
  return Number.isFinite(s.time) && buildMessage(s) === text ? s : null;
}
