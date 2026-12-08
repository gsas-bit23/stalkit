/** Audit #5: Content Security Policy with a per-request nonce, security headers, and the violation report endpoint. */
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { csp, cspHeaderName } from "../lib/csp";
import { parseReports } from "../lib/csp-report";
import config, { SECURITY_HEADERS, THEME_HINT_HEADERS } from "../next.config";
import { proxy } from "../proxy";

vi.mock("server-only", () => ({}));
const directives = (p: string) => Object.fromEntries(p.split("; ").map((d) => { const [k, ...v] = d.split(" "); return [k, v]; }));

describe("policy", () => {
  it("only scripts with this request's nonce run, in production without eval", () => {
    const d = directives(csp("abc"));
    expect(d["script-src"]).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'", "'wasm-unsafe-eval'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(directives(csp("abc", true))["script-src"]).toContain("'unsafe-eval'"); // React's dev build only
  });
  it("the browser may only connect to this app, the chart feed, Pyth and the MagicBlock hosts", () => {
    const connect = directives(csp("n"))["connect-src"];
    expect(connect).toContain("'self'");
    expect(connect).toContain("wss://devnet-tee.magicblock.app");
    expect(connect.every((s: string) => s === "'self'" || /^(https|wss):\/\/[a-z0-9.-]+$/.test(s))).toBe(true); // no wildcards or schemes
    expect(connect.some((s: string) => s.includes("helius"))).toBe(false); // the Helius key stays behind /api/rpc
  });
  it("names the enforcing and the Report-Only header", () => {
    expect(cspHeaderName(false)).toBe("Content-Security-Policy-Report-Only");
    expect(cspHeaderName(true)).toBe("Content-Security-Policy");
  });
});

describe("proxy", () => {
  it("puts a fresh nonce on the response and on the request Next renders from", () => {
    const one = proxy(new NextRequest("http://x/trade"));
    const two = proxy(new NextRequest("http://x/trade"));
    const p1 = one.headers.get("content-security-policy")!, p2 = two.headers.get("content-security-policy")!;
    expect(p1).toMatch(/'nonce-[A-Za-z0-9+/=]{24}'/);
    expect(p1).not.toBe(p2);
    expect(one.headers.get("x-middleware-request-content-security-policy")).toBe(p1); // Next reads the nonce from here
    expect(one.headers.get("reporting-endpoints")).toBe('csp="/api/csp-report"');
  });
  it("enforces by default; CSP_REPORT_ONLY=1 only reports", () => {
    expect(proxy(new NextRequest("http://x/")).headers.get("content-security-policy-report-only")).toBeNull();
    vi.stubEnv("CSP_REPORT_ONLY", "1");
    const r = proxy(new NextRequest("http://x/")).headers;
    expect(r.get("content-security-policy")).toBeNull();
    expect(r.get("content-security-policy-report-only")).toContain("'strict-dynamic'");
    vi.unstubAllEnvs();
  });
  it("allows Phala's PCCS, which the Private rollup's attestation check calls", () => {
    expect(csp("n")).toContain("https://pccs.phala.network");
  });
});

describe("headers on every response", () => {
  it("nosniff, referrer, permissions and no framing", async () => {
    const all = await config.headers!();
    expect(all).toEqual([{ source: "/:path*", headers: [...SECURITY_HEADERS, ...THEME_HINT_HEADERS] }]);
    const h = Object.fromEntries(SECURITY_HEADERS.map((x) => [x.key, x.value]));
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toContain("camera=()");
  });
});

describe("violation reports", () => {
  it("reads both report formats and keeps only origins and paths (no query strings, no tokens)", () => {
    const legacy = { "csp-report": { "effective-directive": "connect-src", "blocked-uri": "https://evil.example/x?token=secret", "document-uri": "https://app/trade?burner=alice" } };
    const api = [{ type: "csp-violation", body: { effectiveDirective: "script-src-elem", blockedURL: "inline", documentURL: "https://app/profile/abc?x=1" } }, { type: "deprecation", body: {} }];
    expect(parseReports(legacy)).toEqual([{ directive: "connect-src", blocked: "https://evil.example", page: "/trade" }]);
    expect(parseReports(api)).toEqual([{ directive: "script-src-elem", blocked: "inline", page: "/profile/abc" }]);
    expect(parseReports(null)).toEqual([]);
    expect(parseReports(Array.from({ length: 50 }, () => api[0]))).toHaveLength(20);
  });
});
