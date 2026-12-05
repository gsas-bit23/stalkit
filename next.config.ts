import type { NextConfig } from "next";
const embedded = { "hasher_wasm_simd_bg.wasm": "./lib/empty.js", "light_wasm_hasher_bg.wasm": "./lib/empty.js" };
const config: NextConfig = { turbopack: { root: __dirname, resolveAlias: embedded }, devIndicators: false, agentRules: false };
export default config;
