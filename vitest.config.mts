import { defineConfig } from "vitest/config";
export default defineConfig({ resolve: { alias: { "@": import.meta.dirname } }, test: { testTimeout: 30_000, hookTimeout: 30_000, server: { deps: { inline: [/@pythnetwork/, /jito-ts/] } } } });
