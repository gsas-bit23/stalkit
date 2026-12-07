import { NextResponse, type NextRequest } from "next/server";
import { csp, cspHeaderName, REPORT_PATH } from "@/lib/csp";

/** A fresh CSP nonce per page request. Next reads it from the request's CSP header and puts it on its own
 *  scripts, so pages render per request (no static HTML) once this runs. */
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const name = cspHeaderName(process.env.CSP_REPORT_ONLY !== "1");
  const policy = csp(nonce, process.env.NODE_ENV === "development");
  const headers = new Headers(req.headers);
  headers.set(name, policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set(name, policy);
  res.headers.set("Reporting-Endpoints", `csp="${REPORT_PATH}"`);
  return res;
}

export const config = {
  // Pages only: API routes return JSON, and static files carry no script.
  matcher: [{ source: "/((?!api/|_next/static|_next/image|favicon.ico|art/|tokens/).*)", missing: [{ type: "header", key: "next-router-prefetch" }] }],
};
