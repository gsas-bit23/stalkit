/** Content Security Policy (audit #5). Session keys and burner wallets sit in localStorage, so injected script
 *  must not run: only scripts carrying this request's nonce (and what they load, via 'strict-dynamic') may.
 *  Enforced. CSP_REPORT_ONLY=1 switches back to Report-Only (no code change) if a wallet or flow turns out to break. */

/** Every origin the browser itself calls. Everything else goes through this app's own /api routes. */
export const CONNECT = [
  "https://api.exchange.coinbase.com", // chart candles and 24 h stats
  "https://hermes.pyth.network",
  "https://devnet-as.magicblock.app", "wss://devnet-as.magicblock.app", // Fast mode (public ER)
  "https://devnet-tee.magicblock.app", "wss://devnet-tee.magicblock.app", // Private mode (TEE)
  "https://api.devnet.solana.com", "wss://api.devnet.solana.com", // wallet-adapter websocket
  "https://pccs.phala.network", // Intel collateral for checking the Private rollup's TDX attestation (@phala/dcap-qvl)
];
/** @solana/wallet-adapter-react-ui's styles.css imports its DM Sans font from Google Fonts. */
export const FONT_CSS = ["https://fonts.googleapis.com"];
export const FONTS = ["https://fonts.gstatic.com"];
/** Solflare's web wallet opens in an iframe when the extension is not installed. */
export const FRAMES = ["https://connect.solflare.com"];

export const REPORT_PATH = "/api/csp-report";

export function csp(nonce: string, dev = false) {
  const d: Record<string, string[]> = {
    "default-src": ["'self'"],
    // 'strict-dynamic': Next's nonced bootstrap may load its chunks; host lists are ignored by modern browsers.
    // 'wasm-unsafe-eval': the private-transfer prover compiles WASM. React's dev build needs eval.
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Tailwind and React style attributes; styles cannot run script.
    "style-src": ["'self'", "'unsafe-inline'", ...FONT_CSS],
    "img-src": ["'self'", "data:", "blob:"], // wallet icons are data: URIs; token art comes through /api/image
    "font-src": ["'self'", ...FONTS], // next/font serves the app's own fonts
    "connect-src": ["'self'", ...CONNECT, ...(dev ? ["ws:"] : [])],
    "frame-src": FRAMES,
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "report-uri": [REPORT_PATH],
    "report-to": ["csp"],
  };
  return Object.entries(d).map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
}

export const cspHeaderName = (enforce: boolean) => (enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only");
