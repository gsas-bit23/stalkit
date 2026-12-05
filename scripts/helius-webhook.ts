/** Creates (or updates) the devnet webhook that feeds /api/helius-webhook. Needs HELIUS_API_KEY and HELIUS_WEBHOOK_SECRET.
 *  Prints the webhook id only: Helius echoes the auth header in its replies. */
import { PROGRAM_ID } from "../lib/perp";

const { HELIUS_API_KEY: key, HELIUS_WEBHOOK_SECRET: secret, APP_URL = "https://stalkit.vercel.app" } = process.env;
if (!key || !secret) throw new Error("HELIUS_API_KEY and HELIUS_WEBHOOK_SECRET are required");
const webhookURL = `${APP_URL}/api/helius-webhook`;

async function api(method: string, path = "", body?: object) {
  const r = await fetch(`https://mainnet.helius-rpc.com/v0/webhooks${path}?api-key=${key}`, {
    method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Helius replied ${r.status}: ${(await r.text()).replaceAll(key!, "").replaceAll(secret!, "").slice(0, 300)}`);
  return r.json();
}

const existing = (await api("GET")).find((w: { webhookURL: string }) => w.webhookURL === webhookURL);
const w = await api(existing ? "PUT" : "POST", existing ? `/${existing.webhookID}` : "", {
  webhookURL, webhookType: "rawDevnet", transactionTypes: ["ANY"], accountAddresses: [PROGRAM_ID.toBase58()], authHeader: secret, txnStatus: "success",
});
console.log(existing ? "updated" : "created", w.webhookID, w.webhookType, w.accountAddresses, "active:", w.active ?? "n/a");
