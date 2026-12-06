/** The display name lives here and nowhere else. */
export const APP_NAME = "Stalkit";
export const TAGLINE = "Perps with a professional network's manners.";

export const CLUSTER = "devnet";
/** The browser talks to our own RPC proxy (app/api/rpc), which adds the Helius key on the server. */
export const browserRpcUrl = () => (typeof window === "undefined" ? PUBLIC_RPC : `${location.origin}/api/rpc`);
const PUBLIC_RPC = "https://api.devnet.solana.com";
/** Only used if something subscribes; the app itself polls. Carries no key. */
export const PUBLIC_WS = "wss://api.devnet.solana.com";
export const REPO_URL = "https://github.com/gsas-bit23/stalkit";
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const mainnetTx = (sig: string) => `https://explorer.solana.com/tx/${sig}`;
export const mainnetAddress = (a: string) => `https://explorer.solana.com/address/${a}`;
/** The Stalkit program on devnet (same value as `address` in lib/idl/solperp.json; tests check they match). */
export const PROGRAM_ADDRESS = "76Kd2dtJHXziubHbGpFLExxLirNBDqu9YMSR48HjofKd";
export const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
