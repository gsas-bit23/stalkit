/** Everything on /docs lives here, as plain data, so it is easy to edit.
 *
 *  Inline markup inside any text string (rendered by components/docs/blocks.tsx):
 *    [[perp]] or [[perp|perpetuals]]  link to a glossary term (#g-perp)
 *    [label](/trade) or [label](#modes) or [label](https://…)
 *    **bold**   `code`
 *
 *  Every number below comes from the code. DOC_FACTS lists the ones that tests/docs.test.ts checks against
 *  the program source, lib/markets.json and lib/config.ts. Keep it that way: if you change a number here,
 *  change it where it really lives first. */
import marketsJson from "./markets.json";
import { PROGRAM_ADDRESS, REPO_URL, explorerAddress } from "./config";

type RawMarket = { symbol: string; name: string; maxLeverage: number; maintenanceBps: number; feeBps: number; oiCap: number; paused?: boolean; rollupOnly?: boolean; community?: boolean; lazerId?: number };
const MARKETS = marketsJson as RawMarket[];

/** Numbers quoted in the docs, with where they come from. */
export const DOC_FACTS = {
  programId: PROGRAM_ADDRESS,
  /** programs/solperp/src/oracle.rs PYTH_MAX_AGE */
  pythMaxAge: 15,
  /** programs/solperp/src/oracle.rs LAZER_MAX_AGE */
  lazerMaxAge: 10,
  /** programs/solperp/src/oracle.rs MAX_CONF_BPS (100 bps = 1%) */
  maxConfPct: 1,
  /** programs/solperp/src/lib.rs LIQ_FEE_BPS (50 bps) */
  liqFeePct: 0.5,
  /** programs/solperp/src/lib.rs BORROW_PER_HOUR (1_000 per 1e8 = 0.001% an hour) */
  borrowPctPerHour: 0.001,
  /** programs/solperp/src/lib.rs MIN_MARGIN (1_000_000 = 1 mUSDC) */
  minMargin: 1,
  /** programs/solperp/src/lib.rs FAUCET_AMOUNT (1_000_000_000 = 1,000 mUSDC) */
  faucetAmount: 1000,
  /** programs/solperp/src/lib.rs FAUCET_COOLDOWN (600 s) */
  faucetCooldownMin: 10,
  /** programs/solperp/src/lib.rs MIN_DELAY / MAX_DELAY */
  timelockMinSec: 30,
  timelockMaxDays: 7,
  /** programs/solperp/src/lib.rs ADMIN_DELAY (86_400 s) */
  adminDelayHours: 24,
  /** lib/markets.json feeBps (10 on every market) */
  feePct: 0.1,
  /** lib/markets.json maintenanceBps (500 on every market) */
  maintenancePct: 5,
  /** components/session-key.tsx DURATIONS */
  sessionDurations: ["15 min", "1 hour", "24 hours"],
  /** components/app-state.tsx AGENT_FUND_SOL */
  sessionGasSol: 0.02,
  /** lib/privacy/program.ts MAX_VIEWERS / PRIVATE_SLOT_COUNT, lib/er.ts ER_SLOT_IDS */
  maxViewers: 8,
  privateSlots: 4,
  fastSlots: 6,
  /** lib/fees.ts MIN_FEE / MAX_FEE (microlamports per compute unit) */
  priorityFeeMin: 1_000,
  priorityFeeMax: 50_000,
  /** components/trade/er-feeds.tsx POLL_MS */
  erFeedPollSec: 15,
} as const;

export const LIVE_MARKET_COUNT = MARKETS.filter((m) => !m.paused).length;

export type Inline = string;
export type DocBlock =
  | { kind: "p"; text: Inline }
  | { kind: "sub"; id: string; title: string }
  | { kind: "list"; items: Inline[]; ordered?: boolean }
  | { kind: "steps"; items: { title: string; body: Inline }[] }
  | { kind: "callout"; tone: "note" | "warning"; title?: string; text: Inline }
  | { kind: "table"; caption: string; head: string[]; rows: Inline[][] }
  | { kind: "glossary"; terms: GlossaryTerm[] }
  | { kind: "faq"; items: { q: string; a: Inline }[] }
  | { kind: "badges" };

export type GlossaryTerm = { id: string; term: string; def: Inline };
export type DocSection = {
  id: string;
  title: string;
  /** One line for search results and the sidebar tooltip. */
  summary: string;
  /** Extra words people might search for. */
  keywords: string[];
  blocks: DocBlock[];
};

export const GLOSSARY: GlossaryTerm[] = [
  { id: "perp", term: "Perp (perpetual future)", def: "A bet on a price going up (long) or down (short). You never own the coin, and there is no end date." },
  { id: "long-short", term: "Long / short", def: "Long wins when the price goes up. Short wins when the price goes down." },
  { id: "margin", term: "Margin (collateral)", def: "The money you put into one position. If the trade goes badly, this is what you can lose." },
  { id: "leverage", term: "Leverage", def: "How many times bigger your position is than your margin. 100 mUSDC at 5x controls a 500 mUSDC position. Gains and losses grow by the same factor." },
  { id: "notional", term: "Position size (notional)", def: "Margin × leverage, in dollars. Fees are a percentage of this." },
  { id: "liquidation", term: "Liquidation", def: `If losses eat your margin down to the safety line (${DOC_FACTS.maintenancePct}% of the position size), anyone may close the position. They earn a small fee from your margin. Whatever is left comes back to you.` },
  { id: "pnl", term: "PnL", def: "Profit and loss. How much a position has made or lost so far." },
  { id: "mark-price", term: "Mark price", def: "The current price used to value positions. On Stalkit it is the live Pyth price from Solana mainnet." },
  { id: "slippage", term: "Slippage", def: "The gap between the price you saw and the price you got. Stalkit cancels an open if the price moves more than 1% before it lands." },
  { id: "funding", term: "Funding", def: `On many exchanges, longs and shorts pay each other a small fee every few hours. Stalkit has no such payments. Instead every open position pays its market's pool a borrow fee of ${DOC_FACTS.borrowPctPerHour}% of its size per hour.` },
  { id: "oracle", term: "Oracle", def: "A service that brings outside prices onto the blockchain. Stalkit uses Pyth." },
  { id: "musdc", term: "mUSDC", def: "Mock USDC. Free test dollars on Solana devnet. It has no real value." },
  { id: "devnet", term: "Devnet", def: "Solana's public test network. Same software as the real network, but the money is fake." },
  { id: "ephemeral-rollup", term: "Ephemeral rollup (ER)", def: "A short-lived, very fast side chain run by MagicBlock. Your account moves in for a session, trades there, then settles back to Solana." },
  { id: "tee", term: "TEE (trusted execution environment)", def: "A locked area inside a computer chip (here Intel TDX). Code runs inside it and even the machine's owner cannot read the data. MagicBlock · Private runs in one." },
  { id: "session-key", term: "Session key", def: "A temporary key stored in your browser that can trade for you without wallet pop-ups. It cannot withdraw money." },
  { id: "backup-wallet", term: "Backup wallet", def: "A second wallet you choose. If your main key is stolen, it can cancel the thief's moves and pull everything to safety." },
];

const termIds = new Set(GLOSSARY.map((t) => t.id));
export const isGlossaryId = (id: string) => termIds.has(id);

const marketRows: Inline[][] = MARKETS.map((m) => [
  `**${m.symbol}** ${m.name}`,
  `${m.maxLeverage}x`,
  m.paused
    ? "Paused"
    : m.rollupOnly
      ? "Fast and Private only"
      : m.lazerId
      ? "All three modes"
      : "Usually Standard only",
]);

export const DOCS: DocSection[] = [
  {
    id: "what-is-stalkit",
    title: "What Stalkit is",
    summary: "A perp exchange on Solana devnet that can hide your positions.",
    keywords: ["intro", "overview", "about", "privacy", "hyperliquid", "why"],
    blocks: [
      { kind: "p", text: "Stalkit is a place to trade [[perp|perps]] on Solana. It runs on [[devnet]], so all money is free test money ([[musdc|mUSDC]]). Prices are real: they come live from Solana mainnet." },
      { kind: "sub", id: "why-privacy", title: "Why privacy matters" },
      { kind: "p", text: "On Hyperliquid and most other perp exchanges, every open position is public. Anyone can see your size, your entry and your [[liquidation]] price. Other traders can copy you, or push the price toward your liquidation price to hunt you." },
      { kind: "p", text: "Stalkit can hide your positions. In **MagicBlock · Private** mode, size, side, entry, margin, liquidation price and PnL stay hidden on-chain while your session runs. See [The three modes](#modes)." },
      { kind: "callout", tone: "warning", title: "Honest limits", text: "Private mode hides positions, not wallets. Your wallet address, deposits and withdrawals are still public. [What is and is not private](#privacy)." },
      { kind: "sub", id: "what-else", title: "What else you get" },
      { kind: "list", items: [
        "**Send a position** to another wallet without closing it.",
        "**Backup wallet rescue** if your key is stolen. See [Security](#backup).",
        "**One-click trading** with a [[session-key|session key]].",
        "**A social layer:** profiles, follows, messages and a trades feed. See [Social](#social).",
      ] },
    ],
  },
  {
    id: "getting-started",
    title: "Getting started",
    summary: "Wallet, devnet SOL, free test money and your first trade.",
    keywords: ["start", "begin", "first trade", "wallet", "phantom", "faucet", "sol", "musdc", "claim", "test money", "connect"],
    blocks: [
      { kind: "p", text: "You need three things: a Solana wallet, a little devnet SOL for network fees, and free mUSDC to trade with." },
      { kind: "steps", items: [
        { title: "Connect a wallet", body: "Install a Solana wallet such as Phantom, switch it to **Devnet**, then press **Connect wallet** on [Trade](/trade)." },
        { title: "Get devnet SOL", body: "Every transaction needs a tiny network fee in SOL. Get free devnet SOL at [faucet.solana.com](https://faucet.solana.com)." },
        { title: "Claim test money", body: `On [Trade](/trade), open the **Account** card and press **Get 1,000 test mUSDC**. You can claim ${DOC_FACTS.faucetAmount.toLocaleString("en-US")} mUSDC once every ${DOC_FACTS.faucetCooldownMin} minutes. It goes straight into your trading account.` },
        { title: "Pick a market", body: "Choose a row in the **Markets** table, for example SOL." },
        { title: "Pick a mode", body: "At the top of the ticket choose **Solana · Standard** for your first trade. It needs no setup. [Compare modes](#modes)." },
        { title: "Set your trade", body: "Choose **Long** or **Short**, type your **Margin** in mUSDC and drag **Leverage**. The ticket shows position size, liquidation price and fee before you trade." },
        { title: "Open, then close", body: "Press **Open long** (or short) and approve in your wallet. Your position appears under **Your positions**. Press **Close** to take your profit or loss back." },
      ] },
      { kind: "callout", tone: "note", text: "Just looking? Add `?burner=alice` to the address to get a throwaway devnet test wallet stored in your browser. `?burner=off` turns it off." },
    ],
  },
  {
    id: "modes",
    title: "The three modes",
    summary: "Private, Fast and Standard: what each does and when to use it.",
    keywords: ["private", "fast", "standard", "magicblock", "solana", "execution", "mode", "rollup", "tee", "speed", "compare"],
    blocks: [
      { kind: "p", text: "Every trade runs in one of three modes. You pick the mode at the top of the trade ticket. All three use the same Stalkit program and the same backup-wallet rescue." },
      { kind: "badges" },
      { kind: "sub", id: "mode-private", title: "MagicBlock · Private" },
      { kind: "p", text: "Your account moves into a private [[ephemeral-rollup|ephemeral rollup]] that runs inside a [[tee|TEE]] (Intel TDX). While your session runs, size, side, entry, margin, liquidation price and PnL are hidden from everyone except you and the wallets on your list." },
      { kind: "list", items: [
        `**Use it when:** you do not want others to see or copy your positions.`,
        `**Speed:** about 130 to 250 ms per trade, end to end (measured on the live site): one network round trip to the rollup.`,
        `**Trade-off:** you trust MagicBlock's chip and operator. Before you can leave, you must close every position. When you leave, your net result becomes public.`,
        `**Slots:** up to ${DOC_FACTS.privateSlots} open positions per session.`,
      ] },
      { kind: "sub", id: "mode-fast", title: "MagicBlock · Fast" },
      { kind: "p", text: "Your account moves into MagicBlock's public ephemeral rollup. Trades confirm in about 200 ms end to end (measured on the live site), one network round trip (one rollup block is about 10 ms). Positions are public." },
      { kind: "list", items: [
        "**Use it when:** you want speed and do not need privacy.",
        "**Trade-off:** you trust MagicBlock's operator. Press **Commit to Solana** to save progress, or **Exit & settle** to go back.",
        `**Slots:** up to ${DOC_FACTS.fastSlots} open positions per session.`,
      ] },
      { kind: "sub", id: "mode-standard", title: "Solana · Standard" },
      { kind: "p", text: "Plain Solana. No session to start. Each trade takes about 1.3 s (measured median on devnet). Everything is public." },
      { kind: "list", items: [
        "**Use it when:** it is your first trade, or a market is not available in the rollups.",
        "**Trade-off:** slower, and anyone can read your positions.",
      ] },
      { kind: "table", caption: "The three modes side by side", head: ["", "MagicBlock · Private", "MagicBlock · Fast", "Solana · Standard"], rows: [
        ["Where it runs", "Private rollup in a TEE", "Public rollup", "Solana devnet"],
        ["Speed", "~130–250 ms", "~200 ms", "~1.3 s"],
        ["Who sees positions", `You, your backup, the liquidation keeper, your session key, up to ${DOC_FACTS.maxViewers} viewers`, "Everyone", "Everyone"],
        ["Your wallet address", "Public", "Public", "Public"],
        ["Price source", "MagicBlock real-time oracle", "MagicBlock real-time oracle", "Pyth on Solana"],
        ["Setup", "Start a private session", "Start a Fast session", "None"],
        ["Backup rescue", "Yes", "Yes", "Yes"],
      ] },
      { kind: "sub", id: "how-to-switch", title: "Starting and leaving a session" },
      { kind: "steps", items: [
        { title: "Pick Private or Fast", body: "In the ticket, choose the mode. Trades still use Solana until you start a session." },
        { title: "Start the session", body: "Select the market you want to trade, then press **Start private session** (or **Start Fast session**) in the session card and approve. First, on Solana, your session reserves a share of that market's open-interest limit and pool (up to your collateral times the max leverage). Rollup trades stay within that share, so sessions can never oversell a market together. **Exit & settle** gives back what is left. Your account then moves into the rollup." },
        { title: "Trade", body: "Open and close as usual. Add a [[session-key|session key]] for one-click trading." },
        { title: "Leave", body: "Private: close every position, then press **Exit & settle to Solana**. Fast: press **Exit & settle**. Deposits and withdrawals always run on Solana and will settle your session first." },
      ] },
    ],
  },
  {
    id: "markets",
    title: "Markets",
    summary: `${LIVE_MARKET_COUNT} live markets, which are Fast and Private only, and which are Standard only.`,
    keywords: ["sol", "btc", "eth", "hype", "ray", "jitosol", "jup", "pyth", "jto", "msol", "inf", "jlp", "ore", "paused", "fast and private only", "rollup only", "standard only", "leverage", "list"],
    blocks: [
      { kind: "p", text: `Stalkit lists ${MARKETS.length} markets. ${LIVE_MARKET_COUNT} are live. Each market has its own price feed, leverage limit and money pool, so a loss in one market cannot drain another.` },
      { kind: "table", caption: "All markets", head: ["Market", "Max leverage", "Modes"], rows: marketRows },
      { kind: "sub", id: "rollup-only", title: "Why HYPE and RAY are Fast and Private only" },
      { kind: "p", text: "Nobody keeps a fresh Pyth price for them on Solana mainnet, so they cannot trade in **Solana · Standard**. MagicBlock's rollups do have a live price for both, so they trade in **MagicBlock · Fast** and **MagicBlock · Private**. Pick one of them and the app switches to a rollup mode." },
      { kind: "p", text: "A Fast session cannot exit while a HYPE or RAY position is open: back on Solana it would have no price, so nobody could close or liquidate it. Close those positions first, then press **Exit & settle**. Private sessions already need every position closed before you exit." },
      { kind: "sub", id: "standard-only", title: "Why some markets are Standard only" },
      { kind: "p", text: "Inside the MagicBlock rollups, a market needs a live MagicBlock price. JITOSOL, MSOL, INF, JLP and ORE have none, so the rollup falls back to a copy of the Solana price account, which devnet does not keep fresh. Those markets then trade in **Solana · Standard** only." },
      { kind: "callout", tone: "note", title: "Checked live", text: `The app checks rollup prices every ${DOC_FACTS.erFeedPollSec} seconds, so this list can change. The Markets table on [Trade](/trade) shows the current state in your chosen mode.` },
      { kind: "p", text: "BTC and ETH use community-maintained Pyth price accounts. The prices are Pyth's own and go through the same checks." },
    ],
  },
  {
    id: "prices",
    title: "How prices work",
    summary: "Pyth prices, the 60-second freshness rule and the price relay.",
    keywords: ["pyth", "oracle", "price", "stale", "fresh", "60", "hermes", "relay", "wormhole", "receiver", "too old"],
    blocks: [
      { kind: "p", text: "Prices come from [[oracle|Pyth]], a price network. Stalkit uses the live mainnet price of each market, so your test trades follow the real market." },
      { kind: "sub", id: "freshness", title: "The freshness rule" },
      { kind: "p", text: `On Solana, the program reads a Pyth price account owned by the **Pyth Solana Receiver**. Before any trade it checks that the price is for the right market, is fully verified, is at most **${DOC_FACTS.pythMaxAge} seconds old** by default (a market may be given its own limit between 5 and 60 seconds; on devnet it is 60 seconds, or 35 for BTC and ETH, because free Pyth updates arrive slowly), is not older than the last price that market used, and is not too uncertain (confidence at most ${DOC_FACTS.maxConfPct}%). If any check fails, the trade fails. No Stalkit server is trusted for this.` },
      { kind: "p", text: `Inside MagicBlock rollups the program uses MagicBlock's real-time oracle instead. Those prices must be at most ${DOC_FACTS.lazerMaxAge} seconds old.` },
      { kind: "sub", id: "price-update", title: "How a fresh price gets posted with your trade" },
      { kind: "steps", items: [
        { title: "Check", body: "When you press Open or Close, the app checks the market's price on devnet." },
        { title: "Fetch", body: "If it is too old, the app asks Stalkit's relay (`/api/oracle/update`) for the newest signed Pyth update." },
        { title: "Post", body: "Your wallet signs one approval that posts the update and then runs your trade. The Pyth Receiver checks the Wormhole signatures on chain, so the relay cannot fake a price." },
      ] },
      { kind: "p", text: "The relay needs no API key. It rebuilds the update from Pyth's own recent mainnet transactions. If the server is given a Pyth Hermes key, it uses Hermes first instead." },
      { kind: "callout", tone: "note", text: "Your entry and exit price include Pyth's confidence range, against you. This protects the pool when prices are uncertain." },
    ],
  },
  {
    id: "trading",
    title: "Positions, leverage and fees",
    summary: "Opening, closing, margin, liquidation, fees and risks.",
    keywords: ["open", "close", "leverage", "liquidation", "fee", "fees", "margin", "risk", "send", "transfer", "pnl", "maintenance", "slippage", "funding"],
    blocks: [
      { kind: "sub", id: "open-close", title: "Opening and closing" },
      { kind: "list", items: [
        `Each position has its own [[margin]] (isolated margin). The smallest margin is ${DOC_FACTS.minMargin} mUSDC.`,
        "[[leverage|Leverage]] goes up to 10x on SOL, BTC and ETH, 5x on most others and 3x on INF, JLP and ORE. See [Markets](#markets).",
        "When you open, the ticket sets a 1% price limit. If the price moves further before the trade lands, it fails with \"Price moved past your limit\" ([[slippage]]).",
        "**Close** lets you close 25%, 50%, 75% or all of a position. A partial close works like a full close of that part: it gets the same share of your margin, profit and borrow fee, and the rest stays open at the same entry price. At least 1 mUSDC of margin must stay, and a position waiting to be sent can only be closed in full. Use **Margin** to add or remove margin on an open position.",
        "Your counterparty is the market's pool, priced by Pyth. Each market has an open interest cap.",
      ] },
      { kind: "sub", id: "liquidations", title: "Liquidations" },
      { kind: "p", text: `If your losses bring a position's value down to ${DOC_FACTS.maintenancePct}% of its size, it can be [[liquidation|liquidated]]. The ticket shows the liquidation price before you trade. Liquidation is permissionless: any wallet may do it, and it earns ${DOC_FACTS.liqFeePct}% of the position size, paid from your margin. Whatever margin is left after the loss and the fee comes back to you.` },
      { kind: "sub", id: "fees", title: "Fees" },
      { kind: "table", caption: "What you pay", head: ["Fee", "Amount", "Paid to"], rows: [
        ["Trading fee", `${DOC_FACTS.feePct}% of position size, on open and on close`, "The market's pool"],
        ["Borrow fee", `${DOC_FACTS.borrowPctPerHour}% of position size (at entry) per hour while open, about ${Math.round(DOC_FACTS.borrowPctPerHour * 24 * 365 * 10) / 10}% a year. Taken from your margin when the position closes, and counted toward liquidation`, "The market's pool"],
        ["Liquidation fee", `${DOC_FACTS.liqFeePct}% of position size, at most your margin`, "Whoever liquidates"],
        ["Network fee", "A tiny amount of devnet SOL per transaction", "Solana"],
        ["Funding", "None: longs and shorts do not pay each other", "—"],
      ] },
      { kind: "sub", id: "send-position", title: "Sending a position" },
      { kind: "p", text: "Press **Send** on an open position to hand it to another wallet without closing it. Margin, entry and profit move with it. It waits out a timelock first, then the receiver must accept. The position must be healthy when sent and when accepted. Sending to your own backup wallet is instant." },
      { kind: "sub", id: "risks", title: "Risks" },
      { kind: "callout", tone: "warning", title: "Know before you trade", text: "Leverage makes losses grow as fast as gains. A small price move can liquidate a high-leverage position. This is devnet software for testing: never send real funds to it." },
    ],
  },
  {
    id: "sessions",
    title: "Session keys (one-click trading)",
    summary: "Trade without wallet pop-ups for 15 min, 1 hour or 24 hours.",
    keywords: ["session", "session key", "1-click", "one-click", "agent", "delegate", "revoke", "expiry", "popup"],
    blocks: [
      { kind: "p", text: `A [[session-key|session key]] is a temporary key made in your browser. You approve it once with your main wallet. After that, trades sign themselves, with no pop-ups. Choose ${DOC_FACTS.sessionDurations.join(", ")}.` },
      { kind: "table", caption: "What a session key can and cannot do", head: ["Action", "Session key?"], rows: [
        ["Open and close positions", "Yes, until it expires"],
        ["Add or remove margin", "Yes, until it expires"],
        ["Withdraw money", "**Never**"],
        ["Send a position to another wallet", "**Never**"],
        ["Change your backup wallet or rescue", "**Never**"],
        ["Approve another session key", "**Never**"],
      ] },
      { kind: "list", items: [
        "These limits are enforced by the program on chain, not just by the app.",
        "You can set a **max margin per trade**. Bigger orders ask your main wallet to sign.",
        `The key gets a small gas balance (${DOC_FACTS.sessionGasSol} SOL) from your wallet to pay network fees.`,
        "The key is stored only in this browser. Another browser shows **Other browser** and offers **Replace here**.",
      ] },
      { kind: "sub", id: "revoke", title: "How to revoke" },
      { kind: "p", text: "Press **Revoke session key** in the Session key card (on [Trade](/trade) or [Security](/security)). It is closed on chain at once, and leftover gas is sent back to your wallet." },
      { kind: "callout", tone: "warning", text: "If someone gets into your browser before the key expires, they could trade badly with it. They still cannot withdraw or move your money." },
    ],
  },
  {
    id: "social",
    title: "Social",
    summary: "Profiles, who can see them, follows, messages and the trades feed.",
    keywords: ["profile", "visibility", "everyone", "followers", "following", "only me", "follow", "message", "chat", "feed", "notifications", "sign to view", "viewers"],
    blocks: [
      { kind: "p", text: "Every wallet has a profile with a name, a bio, open positions, a **Stalkit trades** feed and a mainnet portfolio and history." },
      { kind: "sub", id: "visibility", title: "Who can see your profile" },
      { kind: "table", caption: "Profile visibility levels", head: ["Setting", "Who can see your profile here"], rows: [
        ["Everyone", "Anyone who signs to view"],
        ["My followers", "Wallets that follow you"],
        ["People I follow", "Only wallets you follow"],
        ["Only me", "Nobody else. You are not listed in People search."],
      ] },
      { kind: "callout", tone: "warning", text: "This setting is enforced by the Stalkit app, not by the blockchain. Anyone can still read Standard and Fast positions straight from Solana." },
      { kind: "sub", id: "sign-to-view", title: "Sign to view" },
      { kind: "p", text: "Opening someone's profile needs a free wallet signature. No transaction, no fee. The owner gets a notification that you looked." },
      { kind: "sub", id: "follow-message", title: "Following and messages" },
      { kind: "list", items: [
        "Follow traders on [People](/people). Follows also decide who passes \"My followers\" and \"People I follow\".",
        "Send direct messages on [Messages](/messages). Messages are stored in Stalkit's database and are **not** end-to-end encrypted.",
        "[Notifications](/notifications) shows profile views, follows, messages and position alerts (sent, rescued, liquidated).",
      ] },
      { kind: "sub", id: "trades-feed", title: "The trades feed and Private trades" },
      { kind: "p", text: "The **Stalkit trades** feed on a profile lists recent actions from Solana and from the public Fast rollup." },
      { kind: "callout", tone: "note", title: "Never shown for Private trades", text: "The private rollup is never read for the feed, and private trades send no notifications. Size, side, entry, margin, liquidation price and PnL of a Private position are never shown to anyone outside your list." },
      { kind: "p", text: `In Private mode, your profile setting also fills the list of wallets that can read your positions on chain: your chosen viewers first, then followers (or people you follow), up to ${DOC_FACTS.maxViewers}. "Only me" means only you, your backup wallet and the liquidation keeper. Manage it in [Profile](/profile).` },
    ],
  },
  {
    id: "security",
    title: "Security and trust",
    summary: "Backup rescue, what is private, and who you trust.",
    keywords: ["security", "trust", "backup", "rescue", "stolen", "timelock", "tee", "upgrade", "authority", "keeper", "private balance", "helius", "public", "wallet", "admin", "multisig", "proposal"],
    blocks: [
      { kind: "sub", id: "backup", title: "Backup wallet rescue" },
      { kind: "p", text: "Set a [[backup-wallet|backup wallet]] on [Security](/security), ideally one kept on separate hardware. From then on:" },
      { kind: "list", items: [
        "Sending a position always waits out a **timelock**. With a backup set, withdrawals wait too. You or your backup can cancel during the countdown.",
        "Changing or removing the backup also waits, and the current backup stays in charge.",
        "At any time, your backup can press **Rescue everything to me**. One transaction moves every position and all free money to the backup. It needs no price and no health check, so nothing can block it. This also works during Fast and Private sessions.",
        `The protocol sets the timelock length, between ${DOC_FACTS.timelockMinSec} seconds and ${DOC_FACTS.timelockMaxDays} days. The app shows the countdown.`,
      ] },
      { kind: "callout", tone: "warning", text: "Your backup wallet is fully trusted: it can take everything at once. Without a backup, withdrawals are instant and nothing can stop a thief." },
      { kind: "sub", id: "privacy", title: "What is and is not private" },
      { kind: "table", caption: "What other people can see", head: ["", "Visible to others?"], rows: [
        ["Private position size, side, entry, margin, liquidation price, PnL", "**Hidden** while the session runs"],
        ["Standard and Fast positions", "Public"],
        ["Your wallet address", "Public"],
        ["Deposits and withdrawals", "Public"],
        ["That you started or ended a private session, and when", "Public"],
        ["Your net result when you leave a private session", "Public"],
        ["Private balance: amount of a private send", "**Hidden**"],
        ["Private balance: which wallets send and receive", "Public"],
        ["Messages", "Stored by Stalkit, not end-to-end encrypted"],
      ] },
      { kind: "p", text: "**Private balance (beta)** on the [Private](/private) page uses Helius Privacy Rings. Private balances hide amounts, not wallets. A backup wallet cannot rescue a private balance." },
      { kind: "p", text: "If your backup rescues you during a private session, the rescued positions move to Solana in plain view, so the backup can manage them." },
      { kind: "sub", id: "trust", title: "Who you trust" },
      { kind: "list", items: [
        "**MagicBlock's TEE:** Private mode relies on MagicBlock's Intel TDX chip and operator. The app checks the chip's attestation and shows \"TDX verified\".",
        "**MagicBlock's oracle:** inside rollups, prices come from MagicBlock's price pusher.",
        "**Liquidations are permissionless:** any wallet can liquidate an unsafe position on Solana or in a rollup. A liquidation keeper is on every private list so hidden positions can still be liquidated.",
        "**One upgrade key:** the program can be upgraded by a single deployer key (`3n4X…ci7h`, checked on devnet). There is no multisig yet. The admin role, which is separate, can be handed to a multisig (see below).",
        "**Stalkit's servers** hold profiles, follows and messages, and relay RPC calls. The Helius API key stays on the server.",
      ] },
      { kind: "sub", id: "admin", title: "What the admin can change, and when" },
      { kind: "p", text: `The admin key lists markets and tunes a few settings. A change that can only make you safer applies at once. A change that could weaken a protection is first published on chain and waits ${DOC_FACTS.adminDelayHours} hours. You can see pending ones on [Security](/security) and leave before they apply.` },
      { kind: "table", caption: "Admin changes", head: ["Change", "When it applies"], rows: [
        ["Shorter Pyth price age limit, longer safety timelocks, fewer rollup validators", "At once"],
        ["New market (its own pool; others are not affected)", "At once"],
        ["Longer Pyth price age limit", `After ${DOC_FACTS.adminDelayHours} hours`],
        ["Shorter safety timelocks", `After ${DOC_FACTS.adminDelayHours} hours`],
        ["Adding a rollup validator", `After ${DOC_FACTS.adminDelayHours} hours`],
        ["Replacing the liquidation keeper (it can see new private positions)", `After ${DOC_FACTS.adminDelayHours} hours`],
        ["Handing the admin role to another key or a multisig", `After ${DOC_FACTS.adminDelayHours} hours, signed by the new admin`],
      ] },
      { kind: "p", text: "Once the wait is over, anyone can apply a change. The admin can withdraw it before then. The signer for the PRIVTEST demo market's prices can still be replaced at once, so a leaked key can be swapped out quickly; no real market uses it." },
      { kind: "callout", tone: "warning", title: "Devnet only", text: "Stalkit runs only on Solana devnet with test money. It has not been audited." },
    ],
  },
  {
    id: "roadmap",
    title: "Roadmap",
    summary: "Planned work. None of this is built yet.",
    keywords: ["roadmap", "planned", "future", "arcium", "mainnet", "multisig", "funding", "next"],
    blocks: [
      { kind: "callout", tone: "note", title: "Planned, not built", text: "Everything on this list is an idea or plan. None of it works today." },
      { kind: "list", items: [
        "**Arcium:** look at Arcium's encrypted computing as another way to keep positions private, without relying on one chip maker.",
        "**Batched settlement:** combine many traders' private session results, so one person's net result is harder to spot.",
        "**Multisig upgrades:** replace the single upgrade key.",
        "**Funding between longs and shorts:** a rate that depends on which side is larger, in the mainnet program. Today every position pays a fixed borrow fee instead.",
        "**Pyth Pro prices on Solana** for the mainnet program, so Standard trades get prices milliseconds old.",
        "**Mainnet:** only after an audit.",
      ] },
    ],
  },
  {
    id: "faq",
    title: "FAQ",
    summary: "Short answers to common questions.",
    keywords: ["faq", "questions", "real money", "cost", "encrypted"],
    blocks: [
      { kind: "faq", items: [
        { q: "Is this real money?", a: "No. Everything runs on Solana devnet with free test mUSDC. Only the prices are real." },
        { q: "Does Private mode hide my wallet?", a: "No. It hides your open positions. Your wallet address, deposits and withdrawals stay public." },
        { q: "What does signing to view a profile cost?", a: "Nothing. It is a free signature, not a transaction." },
        { q: "Can someone liquidate a hidden position?", a: "Yes, if it is unsafe. The liquidation keeper can see it, and any wallet in the same rollup may try a blind liquidation. A miss reveals only \"not liquidatable\"." },
        { q: "Can my backup rescue me in Private mode?", a: "Yes. The backup is always on your list. Rescued positions move to Solana in plain view." },
        { q: "What is the difference between Private mode and Private balance?", a: "Private mode hides perp positions. Private balance hides how much you send to another trader. Both keep wallets public." },
        { q: "Are messages encrypted?", a: "No. They are stored in Stalkit's database. Do not share secrets in chat." },
      ] },
    ],
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting",
    summary: "What common error messages mean and what to do.",
    keywords: ["error", "help", "problem", "stale", "too old", "paused", "expired", "not connecting", "fail", "sol", "collateral", "slots"],
    blocks: [
      { kind: "table", caption: "Common problems", head: ["You see", "What to do"], rows: [
        ["Wallet will not connect", "Make sure your wallet is set to **Devnet**, refresh the page and press **Connect wallet** again."],
        ["\"This wallet needs devnet SOL for fees\"", "Get free devnet SOL at [faucet.solana.com](https://faucet.solana.com)."],
        ["\"Not enough collateral\"", "Lower the margin, or press **Get 1,000 test mUSDC** in the Account card."],
        ["\"More test money in …\"", `You can claim once every ${DOC_FACTS.faucetCooldownMin} minutes. Wait for the countdown.`],
        ["\"The price got too old before the transaction landed\"", "Prices must be under 60 seconds old (35 for BTC and ETH). Press the button again."],
        ["\"No fresh Pyth price for this market right now\" or \"Waiting for a Pyth price\"", "Pyth has not sent a new price yet. Wait a moment and try again."],
        ["\"Price moved past your limit\"", "The price moved more than 1% while your trade was on its way. Try again."],
        ["\"Pyth price is too uncertain right now\"", "Pyth's confidence range is over 1%. Wait for calmer prices."],
        ["\"Start a Fast session to trade\" or \"Start a private session to trade\"", "HYPE and RAY trade in Fast and Private only. Start a session in the card under the ticket. See [Markets](#rollup-only)."],
        ["**Exit & settle** is greyed out in Fast", "You have an open HYPE or RAY position. Close it first. See [Markets](#rollup-only)."],
        ["\"Solana · Standard only for this market\"", "This market has no live rollup price. Exit your session and trade it in Standard. See [Markets](#standard-only)."],
        ["Private or Fast is greyed out", "Either the market is Standard only, or you are in a session of the other mode. Exit that session first."],
        ["\"Settle Fast Mode to trade on Solana\"", "You still have a rollup session. Press **Exit & settle** in the session card."],
        ["\"Over this ER session's reserved capacity for the market\"", "Your session reserved room on the market you had selected when it started, and this trade needs more, or is on another market. Exit & settle, select the market, and start a new session."],
        ["\"This ER session's pool cannot cover the gain\"", "The win is bigger than the pool your session reserved. Exit & settle, then close the position on Solana, where the whole market pool pays it."],
        ["\"All slots open (close one)\"", `A session holds up to ${DOC_FACTS.privateSlots} private or ${DOC_FACTS.fastSlots} Fast positions. Close one first.`],
        ["\"Close positions to exit\"", "Private sessions cannot leave with open positions. Close them, then press **Exit & settle to Solana**."],
        ["\"Session key has expired\" or the card says Expired", "Press **Re-approve session key**."],
        ["\"Over session limit\"", "The order is bigger than your session's max margin, so your main wallet will be asked to sign."],
        ["\"This wallet has a backup: request the withdrawal first\"", "With a backup wallet, withdrawals wait out a timelock. Press **Request withdrawal**, then **Complete** after the countdown."],
        ["\"Sign in to the private rollup…\"", "Private positions need a free signature to read them. Press **Sign in** in the session card."],
        ["\"Cancelled in wallet\"", "You rejected the request in your wallet. Try again and approve."],
      ] },
    ],
  },
  {
    id: "glossary",
    title: "Glossary",
    summary: "Plain meanings of the words used on Stalkit.",
    keywords: GLOSSARY.map((t) => t.term.toLowerCase()),
    blocks: [{ kind: "glossary", terms: GLOSSARY }],
  },
  {
    id: "links",
    title: "Links",
    summary: "Program address and source code.",
    keywords: ["program", "address", "id", "explorer", "github", "code", "source", "repo"],
    blocks: [
      { kind: "list", items: [
        `**Program on devnet:** [\`${PROGRAM_ADDRESS}\`](${explorerAddress(PROGRAM_ADDRESS)})`,
        `**Source code:** [${REPO_URL.replace("https://", "")}](${REPO_URL})`,
        "**Prices:** [pyth.network](https://pyth.network)",
        "**Rollups:** [magicblock.gg](https://www.magicblock.gg)",
      ] },
    ],
  },
];

export type SearchHit = { id: string; title: string; parent?: string };

/** Cheap search: section titles, summaries, keywords, subheadings and glossary terms. No library. */
export function searchDocs(query: string, docs: DocSection[] = DOCS): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: SearchHit[] = [];
  for (const s of docs) {
    const hay = [s.title, s.summary, ...s.keywords].join(" ").toLowerCase();
    if (hay.includes(q)) hits.push({ id: s.id, title: s.title });
    for (const b of s.blocks) {
      if (b.kind === "sub" && b.title.toLowerCase().includes(q)) hits.push({ id: b.id, title: b.title, parent: s.title });
      if (b.kind === "glossary") for (const t of b.terms) if (t.term.toLowerCase().includes(q)) hits.push({ id: `g-${t.id}`, title: t.term, parent: s.title });
    }
  }
  const seen = new Set<string>();
  return hits.filter((h) => !seen.has(h.id) && seen.add(h.id));
}

/** Every anchor on the page (sections, subheadings, glossary terms), in order. */
export function allAnchors(docs: DocSection[] = DOCS): string[] {
  return docs.flatMap((s) => [s.id, ...s.blocks.flatMap((b) => (b.kind === "sub" ? [b.id] : b.kind === "glossary" ? b.terms.map((t) => `g-${t.id}`) : []))]);
}
