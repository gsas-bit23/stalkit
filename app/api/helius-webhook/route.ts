import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { notifyFromChain, type RawTx } from "@/lib/server/events";

const hash = (s: string) => createHash("sha256").update(s).digest();

/** Called by Helius for every transaction of our program. Created by scripts/helius-webhook.ts. */
export async function POST(req: Request) {
  const secret = process.env.HELIUS_WEBHOOK_SECRET;
  if (!secret || !timingSafeEqual(hash(req.headers.get("authorization") ?? ""), hash(secret))) return new Response(null, { status: 403 });
  const txs: RawTx[] | null = await req.json().catch(() => null);
  if (!Array.isArray(txs)) return new Response(null, { status: 400 });
  // Helius gives up after one second, so answer first. It won't redeliver after that, so retry here.
  after(() => Promise.all(txs.map(async (tx) => {
    for (let i = 0; i < 4; i++) {
      try { return await notifyFromChain(tx); } catch (e) {
        console.error("webhook:", e instanceof Error ? e.message.slice(0, 80) : "unknown");
        await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
      }
    }
  })));
  return new Response(null, { status: 200 });
}
