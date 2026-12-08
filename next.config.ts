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
/** Ask Chromium for the device's light/dark setting on every request; Critical-CH retries the very first request with
 *  it, so a new visitor's first page is already in their theme (lib/theme.ts resolveTheme). */
export const THEME_HINT_HEADERS = [
  { key: "Accept-CH", value: "Sec-CH-Prefers-Color-Scheme" },
  { key: "Critical-CH", value: "Sec-CH-Prefers-Color-Scheme" },
  { key: "Vary", value: "Sec-CH-Prefers-Color-Scheme" },
];
const config: NextConfig = {
  turbopack: { root: __dirname, resolveAlias: embedded },
  devIndicators: false,
  agentRules: false,
  headers: async () => [{ source: "/:path*", headers: [...SECURITY_HEADERS, ...THEME_HINT_HEADERS] }],
};
export default config;
