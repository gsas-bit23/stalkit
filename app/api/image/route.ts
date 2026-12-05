import { timingSafeEqual } from "node:crypto";
import { mac } from "@/lib/server/auth";

/** Token and NFT pictures, resized by Helius' image CDN. They go through here so that whoever made an NFT cannot see
 *  who is looking at it. Only addresses signed by imageUrl() are fetched, so this is not an open proxy. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, src = q.get("u") ?? "", given = Buffer.from(q.get("s") ?? "", "hex"), want = mac(src, "image");
  if (given.length !== want.length || !timingSafeEqual(given, want)) return new Response(null, { status: 403 });
  const r = await fetch(`https://cdn.helius-rpc.com/cdn-cgi/image/width=96/${src}`, { signal: AbortSignal.timeout(8_000), cache: "no-store" }).catch(() => null);
  const type = r?.headers.get("content-type") ?? "";
  const body = r?.ok && type.startsWith("image/") ? await r.arrayBuffer().catch(() => null) : null;
  if (!body || body.byteLength > 2_000_000) return new Response(null, { status: 404, headers: { "cache-control": "public, s-maxage=3600" } });
  return new Response(body, { headers: {
    "content-type": type, "cache-control": "public, max-age=86400, s-maxage=604800",
    // SVGs may contain scripts. They must not run if someone opens the picture directly.
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "x-content-type-options": "nosniff",
  } });
}
