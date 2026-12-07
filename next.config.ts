import type { NextConfig } from "next";
const embedded = { "hasher_wasm_simd_bg.wasm": "./lib/empty.js", "light_wasm_hasher_bg.wasm": "./lib/empty.js" };
/** On every response. The CSP itself is per request (proxy.ts) because it carries a nonce. */
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  // Same as the CSP's frame-ancestors 'none', which browsers ignore while the CSP is Report-Only.
  { key: "X-Frame-Options", value: "DENY" },
];
const config: NextConfig = {
  turbopack: { root: __dirname, resolveAlias: embedded },
  devIndicators: false,
  agentRules: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
};
export default config;
