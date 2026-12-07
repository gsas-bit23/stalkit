import { NextResponse } from "next/server";
import { notifyFromErSig, syncRecentErNotifications } from "@/lib/server/events";
import { limited } from "@/lib/server/rpc";

const SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,100}$/;

/** Server-side ER notification ingestion: verifies the confirmed tx directly on the MagicBlock ER RPC. */
export async function POST(req: Request) {
  // Unauthenticated, and each call costs ER RPC reads and database writes.
  if (limited(req, 30, "er-notify")) return NextResponse.json({ error: "Too many requests, slow down" }, { status: 429 });
  const body = await req.json().catch(() => null) as { sig?: string; sync?: boolean } | null;
  if (!body) return NextResponse.json({ error: "bad body" }, { status: 400 });
  if (typeof body.sig === "string") {
    if (!SIG_RE.test(body.sig)) return NextResponse.json({ error: "bad signature" }, { status: 400 });
    const added = await notifyFromErSig(body.sig).catch(() => 0);
    return NextResponse.json({ added });
  }
  if (body.sync) {
    // Never forced from outside: the server-side throttle (one sync per 8 s) always applies.
    const added = await syncRecentErNotifications(15).catch(() => 0);
    return NextResponse.json({ added });
  }
  return NextResponse.json({ error: "missing sig or sync" }, { status: 400 });
}
