/** The display name lives here and nowhere else. */
export const APP_NAME = "Stalkit";
export const TAGLINE = "Perps with a professional network's manners.";

export const CLUSTER = "devnet";
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
export const REPO_URL = "https://github.com/gsas-bit23/stalkit";
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
