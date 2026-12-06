import Link from "next/link";
import { APP_NAME, REPO_URL } from "@/lib/config";
import { BurnerRedirect } from "@/components/landing/BurnerRedirect";
import { LandingNav } from "@/components/landing/LandingNav";
import { HeroVisual } from "@/components/landing/HeroVisual";
import { ChapterStack } from "@/components/landing/ChapterStack";
import { StatsStrip } from "@/components/landing/StatsStrip";
import { TradePreview } from "@/components/landing/TradePreview";
import { ViewedToast } from "@/components/landing/ViewedToast";
import { LandingEffects } from "@/components/landing/LandingEffects";
import { DecryptText } from "@/components/landing/DecryptText";
import { MarketsTeaser } from "@/components/landing/MarketsTeaser";
import { MobileDisclosure } from "@/components/landing/MobileDisclosure";

const MARKETS = [
  { sym: "SOL", pair: "SOL-PERP", lev: "10x" },
  { sym: "BTC", pair: "BTC-PERP", lev: "10x" },
  { sym: "ETH", pair: "ETH-PERP", lev: "10x" },
  { sym: "JitoSOL", pair: "JITOSOL-PERP", lev: "5x" },
  { sym: "JUP", pair: "JUP-PERP", lev: "5x" },
  { sym: "PYTH", pair: "PYTH-PERP", lev: "5x" },
  { sym: "JTO", pair: "JTO-PERP", lev: "5x" },
  { sym: "mSOL", pair: "MSOL-PERP", lev: "5x" },
  { sym: "INF", pair: "INF-PERP", lev: "3x" },
  { sym: "JLP", pair: "JLP-PERP", lev: "3x" },
  { sym: "ORE", pair: "ORE-PERP", lev: "3x" },
] as const;

const STEPS = [
  {
    num: "01",
    title: "Connect & grab devnet mUSDC",
    body: "Connect a Solana wallet (Phantom or Solflare) and claim devnet test money (mUSDC). No real funds are at risk while live prices come straight from mainnet Pyth.",
  },
  {
    num: "02",
    title: "Approve once for one-click trading",
    body: "One signature creates a browser-local trading key with an expiry (15 min, 1 hour, or 24 hours) and an optional per-trade margin cap. After that, trades execute without wallet popups.",
  },
  {
    num: "03",
    title: "Trade 11 markets at mainnet Pyth prices",
    body: "Open isolated-margin positions across 11 Solana assets. Positions appear instantly as pending via optimistic UI, then confirm in ~600 ms end-to-end in MagicBlock ER/TEE (~10 ms ER block time) or ~1.3 s on Solana.",
  },
  {
    num: "04",
    title: "Control privacy, follow, send & rescue",
    body: "Set who can view your profile, register a backup wallet for theft recovery, follow and message traders, and transfer open positions to another wallet without closing them.",
  },
] as const;

const FAQS = [
  {
    q: "Is this real money?",
    a: "No. All trading on Stalkit uses Solana devnet test money (mock USDC / mUSDC). However, live market prices, portfolio snapshots, and wallet histories are read from Solana mainnet (Pyth prices via Helius) so the trading experience reflects real markets.",
    defaultOpen: true,
  },
  {
    q: "Is my profile private on-chain?",
    a: "No. Profile visibility (Everyone, My followers, People I follow, Only me) is enforced by the Stalkit app, not by the Solana blockchain. On-chain accounts, trades, and balances are always public on Solana.",
  },
  {
    q: "What does sign-to-view cost?",
    a: "Nothing. Signing to view a profile is a free, gasless off-chain wallet signature—no transaction is sent and no fee is paid. The profile owner receives a notification that your wallet viewed their page.",
  },
  {
    q: "What if my key is stolen?",
    a: 'If you registered a backup wallet (ideally a separate hardware wallet), transfers and withdrawals must wait out a timelock that either you or your backup can cancel. Changing the backup also waits while the current backup stays in charge. Your backup can run one "Rescue everything to me" transaction—needing no price feed and no health check—to sweep all positions across every market and all free collateral. Note that the backup wallet is fully trusted.',
  },
  {
    q: "What can the approve-once trading key do?",
    a: "It can only open positions, close positions, and adjust margin—subject to an expiry (15 min, 1 hour, or 24 hours) and an optional per-trade margin cap. Enforced on-chain, it can never withdraw funds, transfer positions, change your backup wallet, or approve other keys. The key stays in your browser and can be revoked anytime.",
  },
  {
    q: "Do private balances hide my wallet address?",
    a: "No. Powered by Helius Privacy Rings on devnet, private balances hide the AMOUNT of a private send only. The wallets involved, as well as amounts added or withdrawn, remain public. They do not hide wallet addresses or make wallets unlinkable.",
  },
  {
    q: "Which markets are supported?",
    a: "Stalkit currently supports 11 isolated perpetual markets, each with its own mainnet Pyth feed: SOL, BTC, ETH (up to 10x leverage), and JitoSOL, JUP, PYTH, JTO, mSOL, INF, JLP, and ORE (3x–5x leverage).",
  },
  {
    q: "Are chats end-to-end encrypted?",
    a: "No. In-app messages are stored in the Stalkit application database and are not end-to-end encrypted. Do not share sensitive keys or secrets in chat.",
  },
] as const;

export default function LandingPage() {
  return (
    <div id="top">
      <BurnerRedirect />
      <LandingEffects />
      <LandingNav />

      <main>
        {/* ================================================================
            HERO
            ================================================================ */}
        <section className="hero" aria-label="Introduction">
          <HeroVisual />

          <div className="container">
            <div className="hero-content">
              <div className="hero-meta">
                <span className="meta-pill">
                  <span className="pulse-dot" aria-hidden="true" />
                  Solana Devnet · Test Money
                </span>
                <span className="meta-pill">Perps + Social Layer + Safety Net</span>
              </div>

              <h1 className="hero-headline">
                <span className="line-mask">TRADE PERPS.</span>
                <span className="line-mask stroke-text">CHOOSE WHO&apos;S</span>
                <span className="line-mask holo-text">WATCHING.</span>
              </h1>

              <p className="hero-subhead">
                {APP_NAME} is a Solana perp exchange where you control who can see your profile, get
                told who looked, hand an open position to another wallet, and let a backup wallet
                rescue your account if your key is stolen.
              </p>

              <div className="hero-ctas">
                <Link href="/trade" className="btn btn--primary">
                  Launch app
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 17L17 7M9 7h8v8" />
                  </svg>
                </Link>
                <a href="#how" className="btn btn--ghost">
                  How it works
                </a>
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn--link"
                >
                  View code
                </a>
              </div>

              <div className="hero-badges">
                <span className="hero-badge">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M9 12l2 2 4-4" />
                  </svg>
                  Devnet test money
                </span>
                <span className="hero-badge">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z" />
                  </svg>
                  Mainnet Pyth prices
                </span>
                <span className="hero-badge">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  One approval, then one-click trading
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================
            PINNED COLOUR-SECTION STACK (01 / 02 / 03)
            ================================================================ */}
        <ChapterStack />

        {/* ================================================================
            LIVE-STATS STRIP + 11-MARKET MARQUEE
            ================================================================ */}
        <StatsStrip />

        <div className="marquee-band" aria-label="11 supported perpetual markets">
          <div className="marquee-track">
            {[0, 1].map((dup) => (
              <div key={dup} className="marquee-group" aria-hidden={dup === 1}>
                {MARKETS.map((m) => (
                  <span key={`${dup}-${m.sym}`} className="ticker-item">
                    {m.sym} <span className="ticker-lev">{m.lev}</span>
                    <span className="ticker-sep" aria-hidden="true">
                      /
                    </span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ================================================================
            HOW IT WORKS (01-04)
            ================================================================ */}
        <section id="how" className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">How it works</span>
                <h2 className="section-title">
                  FOUR STEPS TO <span className="holo-text">DEVNET PERPS</span>
                </h2>
              </div>
              <p className="section-lead">
                Connect once, approve a scoped browser-local trading key, trade 11 Pyth-priced
                markets in ~1.3 seconds, and configure your social privacy and backup safety net.
              </p>
            </div>

            <p className="mobile-carousel-hint" aria-hidden="true">
              Swipe · 4 steps →
            </p>
            <div className="steps-grid">
              {STEPS.map((step) => (
                <article key={step.num} className="step-card tilt-card holo-reveal">
                  <span className="step-num" aria-hidden="true">
                    {step.num}
                  </span>
                  <div className="step-body">
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ================================================================
            8 FEATURES
            ================================================================ */}
        <section id="features" className="section section--tight">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Capabilities</span>
                <h2 className="section-title">
                  SOCIAL LAYER.
                  <br />
                  <span className="stroke-text">ON-CHAIN</span>{" "}
                  <span className="holo-text">SAFETY NET.</span>
                </h2>
              </div>
              <p className="section-lead">
                Built for traders who want social discovery without losing control of their profile,
                their session keys, or their account if a primary key is compromised.
              </p>
            </div>

            <div className="features-stack">
              <p className="mobile-carousel-hint" aria-hidden="true">
                Swipe · 4 core capabilities →
              </p>
              <div className="features-carousel">
              {/* Row 1 (7 / 5): Feature 1 + Feature 2 */}
              <div className="feat-row feat-row--7-5">
                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">01 / Profile visibility</span>
                    <h3 className="feat-title">Profile privacy levels</h3>
                    <p className="feat-desc">
                      Choose exactly who can open your trader profile. Profiles pair a wallet&apos;s
                      real mainnet portfolio in USD, NFTs, history, and wallet age right alongside
                      its devnet {APP_NAME} trades—each clearly badged and gated by your setting.
                    </p>
                    <ul className="feat-bullets">
                      <li>Four tiers: Everyone, My followers, People I follow, or Only me</li>
                      <li>
                        Mainnet portfolio &amp; history read via Helius, clearly separated from
                        devnet perps
                      </li>
                    </ul>
                    <p className="honest-note">
                      Enforced by the app, not the chain. Solana on-chain accounts remain public.
                    </p>
                  </div>

                  <div className="mock-box" aria-label="Profile visibility selector preview">
                    <div className="privacy-tiers">
                      <div className="tier-chip">
                        <strong>Everyone</strong>
                        <span>Anyone who signs to view</span>
                      </div>
                      <div className="tier-chip is-active">
                        <strong>My followers</strong>
                        <span>Wallets that follow you</span>
                      </div>
                      <div className="tier-chip">
                        <strong>People I follow</strong>
                        <span>Only wallets you chose to follow</span>
                      </div>
                      <div className="tier-chip">
                        <strong>Only me</strong>
                        <span>Nobody else can view it here</span>
                      </div>
                    </div>
                    <div className="badge-row">
                      <span className="mini-pill mini-pill--cyan">Mainnet USD portfolio</span>
                      <span className="mini-pill mini-pill--purple">NFTs &amp; history</span>
                      <span className="mini-pill mini-pill--green">Devnet trades</span>
                    </div>
                  </div>
                </article>

                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">02 / Accountability</span>
                    <h3 className="feat-title">Sign-to-view, with a &ldquo;viewed you&rdquo; alert</h3>
                    <p className="feat-desc">
                      Viewing another trader&apos;s profile requires a free, gasless wallet
                      signature—no transaction and no fee. Every time someone looks, the profile
                      owner receives a notification.
                    </p>
                    <ul className="feat-bullets">
                      <li>Zero gas, off-chain signature verification</li>
                      <li>Instant in-app notification log of who checked your page</li>
                    </ul>
                  </div>

                  <div className="mock-box" aria-label="Viewed-you notification feed preview">
                    <div className="notif-list">
                      <div className="notif-item notif-item--highlight">
                        <div className="notif-left">
                          <span className="avatar-dot" aria-hidden="true">
                            7a
                          </span>
                          <div>
                            <div className="mono" style={{ fontSize: "0.78rem" }}>
                              <strong>0x7a…c3</strong> viewed your profile
                            </div>
                            <div className="dim" style={{ fontSize: "0.72rem" }}>
                              Gasless signature verified
                            </div>
                          </div>
                        </div>
                        <span className="mini-pill mini-pill--pink">Just now</span>
                      </div>
                      <div className="notif-item">
                        <div className="notif-left">
                          <span className="avatar-dot" aria-hidden="true">
                            4m
                          </span>
                          <div>
                            <div className="mono" style={{ fontSize: "0.78rem" }}>
                              <strong>4mKp…9eVx</strong> viewed your profile
                            </div>
                            <div className="dim" style={{ fontSize: "0.72rem" }}>
                              Follower access granted
                            </div>
                          </div>
                        </div>
                        <span className="dim mono" style={{ fontSize: "0.68rem" }}>
                          14m ago
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>

              {/* Row 2 (5 / 7): Feature 3 + Feature 4 */}
              <div className="feat-row feat-row--5-7">
                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">03 / Social graph</span>
                    <h3 className="feat-title">Follow &amp; chat</h3>
                    <p className="feat-desc">
                      Follow traders you respect, see who follows you back, and message them
                      directly inside {APP_NAME} without leaving the terminal.
                    </p>
                    <ul className="feat-bullets">
                      <li>Follow lists also power your profile visibility rules</li>
                      <li>Direct wallet-to-wallet in-app messaging</li>
                    </ul>
                    <p className="honest-note">
                      Honest note: chat is stored in the app&apos;s database and is not end-to-end
                      encrypted.
                    </p>
                  </div>

                  <div className="mock-box" aria-label="In-app trader chat preview">
                    <div className="chat-thread">
                      <div className="chat-bubble">
                        <div className="chat-meta">8kQ2…x9Fa · 14:21</div>
                        Saw your 5x SOL entry. Are you holding through funding?
                      </div>
                      <div className="chat-bubble chat-bubble--me">
                        <div className="chat-meta">You · 14:22</div>
                        Yep—tightened margin and sending half to my cold wallet later.
                      </div>
                    </div>
                  </div>
                </article>

                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">04 / Portable positions</span>
                    <h3 className="feat-title">Send positions to a wallet</h3>
                    <p className="feat-desc">
                      Hand an open perpetual position directly to another Solana wallet without
                      closing it. Collateral margin, entry price, and unrealized PnL travel intact.
                    </p>
                    <ul className="feat-bullets">
                      <li>Receiver must explicitly accept the incoming transfer</li>
                      <li>Position must pass health checks both when sent and when accepted</li>
                      <li>No forced realization or re-entry slippage</li>
                    </ul>
                  </div>

                  <div className="mock-box transfer-card" aria-label="Open position transfer preview">
                    <div className="transfer-route">
                      <span>8kQ2…x9Fa</span>
                      <span className="transfer-arrow" aria-hidden="true">
                        ━━▶
                      </span>
                      <span>Hardware · 3vN9…p4Lm</span>
                    </div>
                    <div>
                      <div className="kv-row">
                        <span className="muted">Market &amp; Side</span>
                        <strong className="mono pnl-pos">SOL-PERP · LONG 5x</strong>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Entry / Margin</span>
                        <span className="mono">$139.10 · 400 mUSDC</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Unrealized PnL</span>
                        <span className="mono pnl-pos">+$47.16 (+11.8%)</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Status</span>
                        <span className="mini-pill mini-pill--cyan">
                          Healthy · Awaiting receiver accept
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
              </div>

              {/* Secondary capabilities (Features 05–08): always open on >= 640px, expandable on mobile */}
              <MobileDisclosure
                label="Show 4 more capabilities (Rescue, Session keys, Private balances, Pyth)"
                closeLabel="Show fewer capabilities"
              >
              {/* Row 3 (Full Spotlight): Feature 5 (Backup-wallet rescue) */}
              <div className="feat-row feat-row--full">
                <article className="feat-card feat-card--spotlight holo-reveal">
                  <div>
                    <span className="feat-index">05 / Theft recovery</span>
                    <h3 className="feat-title">Backup-wallet rescue</h3>
                    <p className="feat-desc">
                      Register a backup wallet—ideally a separate hardware wallet. If your main key
                      is ever stolen, transfers and withdrawals must wait out a timelock that either
                      you or your backup can cancel. Even changing the backup wallet waits out the
                      timelock while the current backup stays in charge.
                    </p>
                    <ul className="feat-bullets">
                      <li>
                        One <strong>&ldquo;Rescue everything to me&rdquo;</strong> transaction
                        sweeps positions from every market and all free collateral straight to the
                        backup
                      </li>
                      <li>
                        Rescue requires no oracle price and no health check—it executes immediately
                      </li>
                      <li>Timelocked withdrawals &amp; backup changes stop an attacker from draining you</li>
                    </ul>
                    <p className="honest-note">
                      Honest line: the backup wallet is fully trusted. Keep it on a separate
                      hardware key.
                    </p>
                  </div>

                  <div className="rescue-visual">
                    <div className="chrome-art-frame">
                      <img
                        src="/art/holo-hero-1280.webp"
                        srcSet="/art/holo-hero-768.webp 768w, /art/holo-hero-1280.webp 1280w"
                        sizes="(max-width: 1120px) 92vw, 560px"
                        alt="Liquid chrome safety vault sculpture"
                        width={1280}
                        height={720}
                        loading="lazy"
                      />
                    </div>
                    <div className="rescue-overlay-card">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "10px",
                          marginBottom: "10px",
                          flexWrap: "wrap",
                        }}
                      >
                        <span className="mono" style={{ fontSize: "0.74rem", color: "var(--h-green)" }}>
                          BACKUP GUARD · ACTIVE
                        </span>
                        <span className="mini-pill mini-pill--pink">Timelock armed</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Backup wallet</span>
                        <span className="mono">Hw91…7kQp</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Pending withdrawal</span>
                        <span className="mono" style={{ color: "var(--h-warn)" }}>
                          Locked 23h 41m · [Cancel]
                        </span>
                      </div>
                      <div className="rescue-btn-mock">
                        Rescue everything to me (no price / health check)
                      </div>
                    </div>
                  </div>
                </article>
              </div>

              {/* Row 4 (7 / 5): Feature 6 + Feature 7 */}
              <div className="feat-row feat-row--7-5">
                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">06 / Scoped session key</span>
                    <h3 className="feat-title">Approve-once trading wallet</h3>
                    <p className="feat-desc">
                      Sign once with your main wallet to mint a browser-local trading key (agent
                      wallet) with an expiry of 15 min, 1 hour, or 24 hours and an optional per-trade margin cap.
                      Permissions are enforced on-chain, and you can revoke anytime.
                    </p>
                    <ul className="feat-bullets">
                      <li>Zero wallet popups while trading; key stays strictly in your browser</li>
                      <li>
                        On-chain program blocks withdrawals, position transfers, backup changes, and
                        key approvals
                      </li>
                    </ul>
                  </div>

                  <div className="mock-box" aria-label="Trading key on-chain permission matrix">
                    <div className="perm-grid">
                      <div className="perm-col perm-col--ok">
                        <h4>Allowed (On-chain)</h4>
                        <ul>
                          <li>✓ Open positions (up to cap)</li>
                          <li>✓ Close positions</li>
                          <li>✓ Adjust margin</li>
                        </ul>
                      </div>
                      <div className="perm-col perm-col--no">
                        <h4>Blocked (On-chain)</h4>
                        <ul>
                          <li>✕ Withdraw collateral</li>
                          <li>✕ Transfer positions</li>
                          <li>✕ Change backup / approve keys</li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </article>

                <article className="feat-card tilt-card holo-reveal">
                  <div>
                    <span className="feat-index">07 / Helius Privacy Rings (Beta)</span>
                    <h3 className="feat-title">Private balances</h3>
                    <p className="feat-desc">
                      Powered by Helius Privacy Rings on devnet. Move mUSDC into a private balance,
                      send privately, and fund a trading account. Your privacy key is derived from a
                      wallet signature and stays in the browser.
                    </p>
                    <ul className="feat-bullets">
                      <li>
                        Hides the <strong>amount</strong> of a private send
                      </li>
                      <li>Wallets involved remain public on Solana</li>
                    </ul>
                    <p className="honest-note">
                      Private balances hide send amounts only—sender and receiver wallet addresses
                      remain public on Solana.
                    </p>
                  </div>

                  <div className="mock-box" aria-label="Private balances flow">
                    <div className="rings-flow">
                      <div className="ring-node">
                        <strong>1. Deposit</strong>
                        <span>mUSDC in (public)</span>
                      </div>
                      <div className="ring-node ring-node--hidden">
                        <strong>2. Private Send</strong>
                        <span>Amount hidden</span>
                      </div>
                      <div className="ring-node">
                        <strong>3. Trade</strong>
                        <span>Move to perp acct</span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>

              {/* Row 5 (Full): Feature 8 (Mainnet Pyth prices + Fast mode) */}
              <div className="feat-row feat-row--full">
                <article className="feat-card holo-reveal">
                  <div className="oracle-split">
                    <div>
                      <span className="feat-index">08 / Trustless oracle execution</span>
                      <h3 className="feat-title">Trustless Pyth prices &amp; MagicBlock execution</h3>
                      <p className="feat-desc">
                        On <strong>Solana · Standard</strong>, every real market reads Pyth Solana
                        Receiver (<code>PriceUpdateV2</code>) accounts directly on-chain—checking
                        full Wormhole verification, feed ID, price age (60 s guard), and
                        confidence (≤ 1%) with no Stalkit server in the loop. Because pools are
                        priced by Pyth rather than a vAMM, a whale or thief cannot push the pool
                        price to drain you.
                      </p>
                      <ul className="feat-bullets">
                        <li>
                          Prefetched fees, blockhashes, and optimistic UI on Solana (~1.3 s median), or ~600 ms end-to-end fills (~10 ms ER block time) via <strong>MagicBlock · Fast</strong> and{" "}
                          <strong>MagicBlock · Private</strong>
                        </li>
                        <li>
                          Live price age in seconds displayed on every trade (60 s guard on Solana,
                          30 s on MagicBlock Real-Time Oracle)
                        </li>
                      </ul>
                    </div>

                    <div className="mock-box">
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "8px",
                          marginBottom: "12px",
                          flexWrap: "wrap",
                        }}
                      >
                        <span className="mono" style={{ fontSize: "0.74rem", color: "var(--h-cyan)" }}>
                          TRUSTLESS ON-CHAIN PRICE CHECKS
                        </span>
                        <span className="mini-pill mini-pill--green">2s ago</span>
                      </div>
                      <div className="oracle-checks">
                        <span className="oracle-check">✓ Wormhole Verified</span>
                        <span className="oracle-check">✓ Feed Owner</span>
                        <span className="oracle-check">✓ Pyth Feed ID</span>
                        <span className="oracle-check">✓ Age ≤ 60s</span>
                        <span className="oracle-check">✓ Conf ≤ 1%</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Pricing model</span>
                        <span className="mono">Pyth Oracle Pool (not vAMM)</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Base layer</span>
                        <span className="mini-pill">Solana · Standard</span>
                      </div>
                      <div className="kv-row">
                        <span className="muted">Rollup modes</span>
                        <span
                          style={{
                            display: "inline-flex",
                            gap: "6px",
                            flexWrap: "wrap",
                            justifyContent: "flex-end",
                          }}
                        >
                          <span className="mini-pill mini-pill--green">MagicBlock · Fast</span>
                          <span className="mini-pill mini-pill--purple">MagicBlock · Private</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              </div>
              </MobileDisclosure>
            </div>
          </div>
        </section>

        {/* ================================================================
            LIVE MARKETS TEASER (#markets) — real mainnet Pyth marks, read-only
            ================================================================ */}
        <section id="markets" className="section section--tight">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Live markets</span>
                <h2 className="section-title">
                  REAL PRICES, <span className="holo-text">RIGHT NOW</span>
                </h2>
              </div>
              <span className="caption-sample">Mainnet Pyth marks · devnet trading</span>
            </div>
            <MarketsTeaser />
          </div>
        </section>

        {/* ================================================================
            TRADING-SCREEN PREVIEW (#trade)
            ================================================================ */}
        <section id="trade" className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Terminal preview · /trade</span>
                <h2 className="section-title">
                  BUILT FOR <span className="holo-text">ONE-CLICK</span> SPEED
                </h2>
              </div>
              <span className="caption-sample">Sample data · Interactive preview</span>
            </div>

            <MobileDisclosure
              label="Try interactive terminal preview"
              closeLabel="Hide terminal preview"
            >
              <TradePreview />
            </MobileDisclosure>
          </div>
        </section>

        {/* ================================================================
            PROFILE-PAGE PREVIEW (#profiles)
            ================================================================ */}
        <section id="profiles" className="section section--tight">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Profile preview · /profile/[wallet]</span>
                <h2 className="section-title">
                  MAINNET CONTEXT.
                  <br />
                  <span className="holo-text">APP-GATED PRIVACY.</span>
                </h2>
              </div>
              <span className="caption-sample">Sample data · App-enforced visibility</span>
            </div>

            <MobileDisclosure
              label="Preview trader profile & sign-to-view alert"
              closeLabel="Hide profile preview"
            >
            <div className="profile-stage holo-reveal">
              <ViewedToast />

              <div className="profile-card">
                <div className="profile-banner-signed">
                  <span>✓ You signed to view: free, no gas. They&apos;ll be notified.</span>
                  <span className="mini-pill mini-pill--cyan">Visible to followers</span>
                </div>

                <div className="profile-header">
                  <div className="profile-id">
                    <div className="profile-avatar" aria-hidden="true">
                      <div className="profile-avatar-inner">8k</div>
                    </div>
                    <div>
                      <div className="profile-wallet">
                        <span>8kQ2…x9Fa</span>
                        <span className="mini-pill mini-pill--purple">sol_marcus.sol</span>
                        <span className="mini-pill">Wallet age: 2y 4m</span>
                      </div>
                      <div className="profile-stats-row">
                        <span>
                          <strong>148</strong> Followers
                        </span>
                        <span>
                          <strong>39</strong> Following
                        </span>
                        <span className="dim">
                          App-enforced privacy (on-chain accounts are public)
                        </span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                    <Link href="/people" className="btn btn--primary btn--sm">
                      Follow
                    </Link>
                    <Link href="/messages" className="btn btn--ghost btn--sm">
                      Message
                    </Link>
                  </div>
                </div>

                <div className="profile-tabs" role="tablist" aria-label="Profile sections">
                  <span className="profile-tab">Positions</span>
                  <span className="profile-tab is-active">Mainnet portfolio</span>
                  <span className="profile-tab">NFTs</span>
                  <span className="profile-tab">History</span>
                </div>

                <MobileDisclosure
                  label="Inspect sample mainnet portfolio & history"
                  closeLabel="Hide sample portfolio & history"
                >
                <div className="profile-body">
                  <div className="portfolio-card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className="mono muted"
                        style={{ fontSize: "0.72rem", textTransform: "uppercase" }}
                      >
                        Mainnet Portfolio (Helius)
                      </span>
                      <span className="mini-pill mini-pill--cyan">Mainnet read-only</span>
                    </div>
                    <div className="portfolio-total">$48,920.40</div>
                    <div className="alloc-bar" aria-label="Sample portfolio allocation bar">
                      <div className="alloc-seg-1" title="SOL 52%" />
                      <div className="alloc-seg-2" title="JitoSOL 24%" />
                      <div className="alloc-seg-3" title="USDC 15%" />
                      <div className="alloc-seg-4" title="JUP & others 9%" />
                    </div>
                    <div className="alloc-legend">
                      <span>
                        <span style={{ color: "#9945FF" }}>●</span> SOL 52%
                      </span>
                      <span>
                        <span style={{ color: "#5BE9FF" }}>●</span> JitoSOL 24%
                      </span>
                      <span>
                        <span style={{ color: "#14F195" }}>●</span> USDC 15%
                      </span>
                      <span>
                        <span style={{ color: "#FF6BD6" }}>●</span> JUP / Other 9%
                      </span>
                    </div>
                  </div>

                  <div className="portfolio-card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "8px",
                        marginBottom: "12px",
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className="mono muted"
                        style={{ fontSize: "0.72rem", textTransform: "uppercase" }}
                      >
                        Recent History (Sample data)
                      </span>
                      <span className="mini-pill mini-pill--green">Badged by network</span>
                    </div>
                    <div className="history-list">
                      <div className="history-row">
                        <div>
                          <strong className="mono">Opened SOL-PERP 5x</strong>
                          <div className="dim" style={{ fontSize: "0.72rem" }}>
                            Devnet {APP_NAME} trade · 12m ago
                          </div>
                        </div>
                        <span className="mini-pill mini-pill--green">Devnet</span>
                      </div>
                      <div className="history-row">
                        <div>
                          <strong className="mono">Swapped 12 SOL → JitoSOL</strong>
                          <div className="dim" style={{ fontSize: "0.72rem" }}>
                            Mainnet wallet history · 3h ago
                          </div>
                        </div>
                        <span className="mini-pill mini-pill--cyan">Mainnet</span>
                      </div>
                      <div className="history-row">
                        <div>
                          <strong className="mono">Sent JUP-PERP position</strong>
                          <div className="dim" style={{ fontSize: "0.72rem" }}>
                            Accepted by 3vN9…p4Lm · 1d ago
                          </div>
                        </div>
                        <span className="mini-pill mini-pill--purple">Transfer</span>
                      </div>
                    </div>
                  </div>
                </div>
                </MobileDisclosure>
              </div>
            </div>
            </MobileDisclosure>
          </div>
        </section>

        {/* ================================================================
            MARKETS GRID (11 Isolated Markets)
            ================================================================ */}
        <section className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">11 Live Markets</span>
                <h2 className="section-title">
                  ISOLATED POOLS.
                  <br />
                  <span className="holo-text">DEDICATED PYTH FEEDS.</span>
                </h2>
              </div>
              <p className="section-lead">
                Every market runs its own isolated pool and mainnet Pyth price feed. 0.1% open/close
                fee and 5% maintenance margin across the board.
              </p>
            </div>

            <MobileDisclosure
              label="Browse all 11 isolated markets"
              closeLabel="Hide market grid"
            >
            <div className="markets-grid holo-reveal">
              {MARKETS.map((m) => (
                <Link key={m.sym} href="/trade" className="market-card tilt-card">
                  <div className="market-card-top">
                    <span className="market-sym">{m.sym}</span>
                    <span className="ticker-lev">Up to {m.lev}</span>
                  </div>
                  <span className="market-meta">{m.pair} · Mainnet Pyth</span>
                </Link>
              ))}
            </div>
            </MobileDisclosure>
          </div>
        </section>

        {/* ================================================================
            HIDDEN VS PUBLIC PRIVACY TABLE (#security)
            ================================================================ */}
        <section id="security" className="section section--tight">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Radical transparency</span>
                <h2 className="section-title">
                  WHAT IS AND <span className="stroke-text">ISN&apos;T</span>{" "}
                  <span className="holo-text">PRIVATE</span>
                </h2>
              </div>
              <p className="section-lead">
                No hand-waving or exaggerated privacy claims. Here is the exact boundary between
                what {APP_NAME} hides and what remains public on Solana.
              </p>
            </div>

            <p className="mobile-carousel-hint" aria-hidden="true">
              Swipe · Hidden vs Public →
            </p>
            <div className="trust-grid holo-reveal">
              <div className="trust-col trust-col--hidden">
                <h3>
                  <span className="mini-pill mini-pill--purple">Hidden</span>
                  Private positions &amp; send amounts
                </h3>
                <ul className="trust-list">
                  <li>
                    <strong>Open positions in MagicBlock · Private</strong>
                    <span>
                      During a private Intel TDX session, open position size, side, entry price,
                      margin, liquidation price, and live PnL are hidden from public observers and
                      only readable by you, your backup, the keeper, and viewers you choose.
                    </span>
                  </li>
                  <li>
                    <strong>Amount of a private send (Beta)</strong>
                    <span>
                      When you send mUSDC privately via Helius Privacy Rings on devnet, the transfer
                      amount is hidden. Your privacy key is derived from a wallet signature and
                      stays in your browser.
                    </span>
                  </li>
                  <li>
                    <strong>Profile page access (App-level only)</strong>
                    <span>
                      {APP_NAME}&apos;s web app gates your profile view behind your visibility tier
                      (Everyone, Followers, Following, Only me) and logs sign-to-view alerts. This
                      is enforced by the app, not the blockchain.
                    </span>
                  </li>
                </ul>
              </div>

              <div className="trust-col trust-col--public">
                <h3>
                  <span className="mini-pill mini-pill--cyan">Public</span>
                  Visible on-chain &amp; app DB
                </h3>
                <ul className="trust-list">
                  <li>
                    <strong>Wallets involved</strong>
                    <span>
                      Private balances hide transfer amounts only—sender and receiver wallet
                      addresses remain public on Solana.
                    </span>
                  </li>
                  <li>
                    <strong>Amounts added &amp; withdrawn</strong>
                    <span>
                      Deposits into and withdrawals out of private balances or trading accounts are
                      public on-chain transactions.
                    </span>
                  </li>
                  <li>
                    <strong>Standard / Fast positions, session boundaries &amp; backup wallets</strong>
                    <span>
                      Positions in Solana · Standard and MagicBlock · Fast, session delegation and
                      net exit settlement, session keys, and registered backup wallets live in
                      public Solana accounts.
                    </span>
                  </li>
                  <li>
                    <strong>In-app chat messages</strong>
                    <span>
                      Stored in the application&apos;s database and not end-to-end encrypted.
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ================================================================
            FAQ (<details>)
            ================================================================ */}
        <section id="faq" className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Questions</span>
                <h2 className="section-title">
                  STRAIGHT <span className="holo-text">ANSWERS</span>
                </h2>
              </div>
            </div>

            <div className="faq-list holo-reveal">
              {FAQS.slice(0, 4).map((item) => (
                <details
                  key={item.q}
                  className="faq-item"
                  open={"defaultOpen" in item ? item.defaultOpen : undefined}
                >
                  <summary>
                    {item.q}
                    <span className="faq-plus" aria-hidden="true">
                      +
                    </span>
                  </summary>
                  <div className="faq-answer">{item.a}</div>
                </details>
              ))}
              <MobileDisclosure
                label={`Show ${FAQS.length - 4} more questions`}
                closeLabel="Show fewer questions"
              >
                {FAQS.slice(4).map((item) => (
                  <details key={item.q} className="faq-item">
                    <summary>
                      {item.q}
                      <span className="faq-plus" aria-hidden="true">
                        +
                      </span>
                    </summary>
                    <div className="faq-answer">{item.a}</div>
                  </details>
                ))}
              </MobileDisclosure>
            </div>
          </div>
        </section>

        {/* ================================================================
            FINAL CTA BAND
            ================================================================ */}
        <section className="section section--tight">
          <div className="container">
            <div className="cta-band holo-reveal">
              <div>
                <span className="eyebrow">Solana Devnet · Free to try</span>
                <h2 className="section-title" style={{ marginBottom: "16px" }}>
                  TRY {APP_NAME.toUpperCase()} <span className="holo-text">ON DEVNET</span>
                </h2>
                <p className="section-lead" style={{ marginBottom: "28px" }}>
                  Claim test mUSDC, approve a scoped trading key in one click, and test live
                  mainnet-priced perps with social visibility controls and backup-wallet rescue.
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" }}>
                  <Link href="/trade" className="btn btn--primary">
                    Launch app
                  </Link>
                  <a
                    href={REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--ghost"
                  >
                    View code on GitHub
                  </a>
                </div>
              </div>

              <div className="cta-logo-wrap" aria-hidden="true">
                <img
                  src="/art/holo-coin-256.webp"
                  alt=""
                  width={256}
                  height={256}
                  loading="lazy"
                />
              </div>
            </div>
          </div>
        </section>
        {/* ================================================================
            PRIVACY DECRYPT BAND (near footer → /private)
            ================================================================ */}
        <section id="privacy-decrypt" className="section section--tight">
          <div className="container">
            <div className="privacy-decrypt-band">
              <div className="privacy-decrypt-copy">
                <DecryptText
                  text="Your position. Your call who sees it."
                  textClassName="privacy-decrypt-headline"
                />
                <p className="privacy-decrypt-note">
                  Keep positions hidden on-chain and shield private send amounts with Helius
                  Privacy Rings. Private balances hide amounts—not wallet addresses.
                </p>
              </div>
              <div className="privacy-decrypt-actions">
                <Link href="/private" className="btn btn--primary">
                  Open Private Mode
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 17L17 7M9 7h8v8" />
                  </svg>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ================================================================
          FOOTER
          ================================================================ */}
      <footer className="site-footer">
        <div className="container">
          <div className="footer-grid">
            <div>
              <a href="#top" className="brand" style={{ marginBottom: "8px" }}>
                <span className="brand-mark">
                  <img
                    src="/art/holo-coin-256.webp"
                    alt={`${APP_NAME} emblem`}
                    width={34}
                    height={34}
                    loading="lazy"
                  />
                </span>
                <span>{APP_NAME.toUpperCase()}</span>
              </a>
              <p className="muted" style={{ fontSize: "0.88rem", maxWidth: "34ch", margin: "8px 0 0" }}>
                The perp exchange with a social layer and a safety net. Built on Solana devnet with
                mainnet Pyth prices.
              </p>
            </div>

            <div className="footer-col">
              <h4>Product</h4>
              <ul>
                <li>
                  <Link href="/trade">Trade</Link>
                </li>
                <li>
                  <Link href="/people">People</Link>
                </li>
                <li>
                  <Link href="/security">Security</Link>
                </li>
                <li>
                  <Link href="/private">Private</Link>
                </li>
              </ul>
            </div>

            <div className="footer-col">
              <h4>Resources</h4>
              <ul>
                <li>
                  <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
                    GitHub
                  </a>
                </li>
                <li>
                  <a href={`${REPO_URL}#readme`} target="_blank" rel="noopener noreferrer">
                    README: How privacy works
                  </a>
                </li>
                <li>
                  <a href="https://pyth.network" target="_blank" rel="noopener noreferrer">
                    Pyth Network
                  </a>
                </li>
                <li>
                  <a href="https://www.helius.dev" target="_blank" rel="noopener noreferrer">
                    Helius
                  </a>
                </li>
              </ul>
            </div>

            <div className="footer-col">
              <h4>Hackathon</h4>
              <p className="muted" style={{ fontSize: "0.88rem", margin: 0 }}>
                Built by <strong>Mateen Abbas</strong> for the Solana Foundation Perps &amp;
                Prediction Markets hackathon.
              </p>
            </div>
          </div>

          <div className="footer-bottom">
            <span>Devnet test money only. Not financial advice.</span>
            <span>{APP_NAME} · Solana Devnet</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
