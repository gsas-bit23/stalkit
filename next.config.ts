import type { NextConfig } from "next";
const config: NextConfig = { turbopack: { root: __dirname }, devIndicators: false, agentRules: false };
export default config;
