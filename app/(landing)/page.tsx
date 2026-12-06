import Link from "next/link";
import { APP_NAME, REPO_URL } from "@/lib/config";
import { BurnerRedirect } from "@/components/landing/BurnerRedirect";
import { LandingNav } from "@/components/landing/LandingNav";
import { HeroVisual } from "@/components/landing/HeroVisual";
import { ChapterStack } from "@/components/landing/ChapterStack";
import { StatsStrip } from "@/components/landing/StatsStrip";
import { LandingEffects } from "@/components/landing/LandingEffects";
import { DecryptText } from "@/components/landing/DecryptText";
import { MarketsTeaser } from "@/components/landing/MarketsTeaser";

/** Landing copy is kept to labels and one short line per section. Explanations live in /docs. */
const MARKETS = [
  { sym: "SOL", lev: "10x" },
  { sym: "BTC", lev: "10x" },
  { sym: "ETH", lev: "10x" },
  { sym: "JitoSOL", lev: "5x" },
  { sym: "JUP", lev: "5x" },
  { sym: "PYTH", lev: "5x" },
  { sym: "JTO", lev: "5x" },
  { sym: "mSOL", lev: "5x" },
  { sym: "INF", lev: "3x" },
  { sym: "JLP", lev: "3x" },
  { sym: "ORE", lev: "3x" },
] as const;

const STEPS = [
  { num: "01", title: "Connect a wallet", body: "Any Solana wallet, set to devnet.", doc: "getting-started" },
  { num: "02", title: "Claim test money", body: "1,000 free mUSDC every 10 minutes.", doc: "getting-started" },
  { num: "03", title: "Pick a mode", body: "MagicBlock · Private, MagicBlock · Fast or Solana · Standard.", doc: "modes" },
  { num: "04", title: "Trade in one click", body: "Optional session key for 15 min, 1 hour, or 24 hours.", doc: "sessions" },
] as const;

const FAQS = [
  { q: "Is this real money?", a: "No. Devnet test money only. Prices are live from mainnet.", defaultOpen: true },
  { q: "Does Private mode hide my wallet?", a: "No. It hides positions. Wallets, deposits and withdrawals stay public." },
  { q: "What if my key is stolen?", a: "A backup wallet can cancel the thief and rescue everything." },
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
              </div>

              <h1 className="hero-headline">
                <span className="line-mask">TRADE PERPS.</span>
                <span className="line-mask stroke-text">CHOOSE WHO&apos;S</span>
                <span className="line-mask holo-text">WATCHING.</span>
              </h1>

              <p className="hero-subhead">Solana perps. Hide your positions when you want to.</p>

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
                <Link href="/docs" className="btn btn--ghost">
                  Read the docs
                </Link>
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
                  One-click trading
                </span>
              </div>
            </div>
          </div>
        </section>

        <ChapterStack />

        <StatsStrip />

        <div className="marquee-band" aria-label="11 live perpetual markets">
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

        <section id="how" className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">How it works</span>
                <h2 className="section-title">
                  START IN <span className="holo-text">FOUR STEPS</span>
                </h2>
              </div>
              <Link href="/docs#getting-started" className="btn btn--link">
                Full guide →
              </Link>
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

        <section id="markets" className="section section--tight">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Live markets</span>
                <h2 className="section-title">
                  REAL PRICES, <span className="holo-text">RIGHT NOW</span>
                </h2>
              </div>
              <span className="caption-sample">Mainnet Pyth prices · devnet trading</span>
            </div>
            <MarketsTeaser />
          </div>
        </section>

        <section id="faq" className="section">
          <div className="container">
            <div className="section-head holo-reveal">
              <div>
                <span className="eyebrow">Questions</span>
                <h2 className="section-title">
                  STRAIGHT <span className="holo-text">ANSWERS</span>
                </h2>
              </div>
              <Link href="/docs#faq" className="btn btn--link">
                More in Docs →
              </Link>
            </div>
            <div className="faq-list holo-reveal">
              {FAQS.map((item) => (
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
            </div>
          </div>
        </section>

        <section id="privacy-decrypt" className="section section--tight">
          <div className="container">
            <div className="privacy-decrypt-band">
              <div className="privacy-decrypt-copy">
                <DecryptText
                  text="Your position. Your call who sees it."
                  textClassName="privacy-decrypt-headline"
                />
                <p className="privacy-decrypt-note">
                  Devnet only. Private mode hides positions, not wallets.{" "}
                  <Link href="/docs#security">What is private →</Link>
                </p>
              </div>
              <div className="privacy-decrypt-actions">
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
                <Link href="/docs" className="btn btn--ghost">
                  Read the docs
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
                Solana perps with private positions. Devnet only.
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
                <li>
                  <Link href="/docs">Docs</Link>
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
                  <Link href="/docs">Docs</Link>
                </li>
                <li>
                  <Link href="/docs#privacy">How privacy works</Link>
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
