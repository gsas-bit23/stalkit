import Link from "next/link";
import type { ReactNode } from "react";
import { APP_NAME, REPO_URL } from "@/lib/config";
import { BurnerRedirect } from "@/components/landing/BurnerRedirect";
import { LandingNav } from "@/components/landing/LandingNav";
import { ChapterStack } from "@/components/landing/ChapterStack";
import { StatsStrip } from "@/components/landing/StatsStrip";
import { DecryptText } from "@/components/landing/DecryptText";
import { MarketsTeaser } from "@/components/landing/MarketsTeaser";
import { LIVE_MARKET_COUNT, LIVE_MARKET_LIST } from "@/lib/market-list";
import honesty from "@/components/honesty/honesty.module.css";
import { Peek } from "@/components/art/Peek";
import { LogoMark } from "@/components/art/LogoMark";

/** Landing copy is kept to labels and one short line per section. Explanations live in /docs.
 *  Styled with the same Soft Studio tokens, cards and buttons as the app pages. */
const MARKETS = LIVE_MARKET_LIST;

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

const Arrow = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 17L17 7M9 7h8v8" />
  </svg>
);

const primary = "studio-btn studio-btn-primary inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold";
const plain = "studio-btn studio-btn-plain inline-flex min-h-[44px] items-center justify-center rounded-full px-5 text-sm font-semibold";
const linkCls = "inline-flex min-h-[44px] items-center text-sm font-semibold text-accent-deep hover:underline";

function SectionHead({ eyebrow, title, aside }: { eyebrow: string; title: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-semibold tracking-wide text-accent-deep uppercase">{eyebrow}</p>
        <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{title}</h2>
      </div>
      {aside}
    </div>
  );
}

export default function LandingPage() {
  return (
    <div id="top">
      <BurnerRedirect />
      <LandingNav />

      <main className="space-y-14 pb-6 sm:space-y-20">
        {/* Hero */}
        <section aria-label="Introduction" className="mx-auto grid max-w-7xl items-center gap-8 px-4 pt-8 sm:px-5 sm:pt-12 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold text-accent-deep">
              <span className="landing-pulse size-2 rounded-full bg-up" aria-hidden="true" />
              Solana Devnet · Test Money
            </span>
            <h1 className="mt-5 text-4xl leading-[1.05] font-extrabold tracking-tight text-ink sm:text-5xl lg:text-6xl">
              Trade perps.
              <br />
              Choose who&apos;s <span className="landing-accent">watching.</span>
            </h1>
            <p className="mt-5 max-w-lg text-lg leading-relaxed text-dim">Solana perps. Hide your positions when you want to.</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link href="/trade" className={primary}>
                Launch app <Arrow />
              </Link>
              <Link href="/docs" className={plain}>
                Read the docs
              </Link>
            </div>
            <div className="mt-6 flex flex-wrap gap-2 text-xs font-medium text-dim">
              {["Devnet test money", "Mainnet Pyth prices", "One-click trading"].map((b) => (
                <span key={b} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel/80 px-3 py-1">
                  <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
                  {b}
                </span>
              ))}
            </div>
          </div>
          <div className="studio-card relative flex aspect-[16/10] items-center justify-center overflow-hidden bg-[#F5F2FF] p-6">
            <Peek pose="shh" label="Peek, Stalkit's mascot, holding a finger to its lips" className="h-[78%] w-auto" />
            <span className="absolute left-5 top-5 rounded-full border border-line bg-panel px-3 py-1 font-mono text-xs text-dim">Size ••••</span>
            <span className="absolute bottom-5 right-5 rounded-full border border-line bg-panel px-3 py-1 text-xs font-semibold text-accent-deep">Only you can see it</span>
          </div>
        </section>

        <StatsStrip />

        <ChapterStack />

        {/* Markets ticker */}
        <div className="landing-marquee-band overflow-hidden border-y border-line/80 bg-panel/70 py-3" aria-label={`${LIVE_MARKET_COUNT} live perpetual markets`}>
          <div className="landing-marquee">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex shrink-0 items-center gap-6 pr-6" aria-hidden={dup === 1}>
                {MARKETS.map((m) => (
                  <span key={`${dup}-${m.sym}`} className="inline-flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap text-ink">
                    {m.sym}
                    <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[11px] font-medium text-accent-deep">{m.lev}</span>
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>

        <section id="how" className="mx-auto max-w-7xl scroll-mt-24 px-4 sm:px-5">
          <SectionHead
            eyebrow="How it works"
            title={<>Start in <span className="landing-accent">four steps</span></>}
            aside={<Link href="/docs#getting-started" className={linkCls}>Full guide →</Link>}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step) => (
              <Link key={step.num} href={`/docs#${step.doc}`} className="studio-card studio-card-interactive block p-5">
                <span className="inline-flex size-9 items-center justify-center rounded-full bg-raised font-mono text-sm font-medium text-accent-deep" aria-hidden="true">
                  {step.num}
                </span>
                <h3 className="mt-3 text-base font-bold text-ink">{step.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-dim">{step.body}</p>
              </Link>
            ))}
          </div>
        </section>

        <section id="markets" className="mx-auto max-w-7xl scroll-mt-24 px-4 sm:px-5">
          <SectionHead
            eyebrow="Live markets"
            title={<>Real prices, <span className="landing-accent">right now</span></>}
            aside={<span className="text-xs text-dim">Mainnet Pyth prices · devnet trading</span>}
          />
          <MarketsTeaser />
        </section>

        <section id="faq" className="mx-auto max-w-3xl scroll-mt-24 px-4 sm:px-5">
          <SectionHead
            eyebrow="Questions"
            title={<>Straight <span className="landing-accent">answers</span></>}
            aside={<Link href="/docs#faq" className={linkCls}>More in Docs →</Link>}
          />
          <div className="space-y-3">
            {FAQS.map((item) => (
              <details key={item.q} className="landing-faq studio-card p-0" open={"defaultOpen" in item ? item.defaultOpen : undefined}>
                <summary className="flex min-h-[52px] cursor-pointer items-center justify-between gap-4 px-5 py-3 text-base font-semibold text-ink">
                  {item.q}
                  <span className="landing-faq-plus text-xl leading-none text-accent-deep transition-transform" aria-hidden="true">+</span>
                </summary>
                <p className="px-5 pb-4 text-sm leading-relaxed text-dim">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="privacy-decrypt" className="mx-auto max-w-7xl px-4 sm:px-5">
          <div className="studio-card flex flex-col gap-6 bg-gradient-to-br from-panel via-[#FAF8FF] to-raised/90 p-6 sm:p-8 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <h2 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                <DecryptText text="Your position. Your call who sees it." className={honesty.decryptLight} />
              </h2>
              <p className="mt-2 text-sm text-dim">
                Devnet only. Private mode hides positions, not wallets.{" "}
                <Link href="/docs#security" className="font-semibold text-accent-deep hover:underline">What is private →</Link>
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-3">
              <Link href="/trade" className={primary}>
                Launch app <Arrow />
              </Link>
              <Link href="/docs" className={plain}>
                Read the docs
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="mt-8 border-t border-line/80 bg-panel/65">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 sm:px-5 lg:grid-cols-[1.4fr_1fr_1fr_1.4fr]">
          <div>
            <a href="#top" className="inline-flex items-center gap-2.5">
              <LogoMark className="size-8" />
              <span className="text-lg font-bold tracking-tight text-ink">{APP_NAME}</span>
            </a>
            <p className="mt-2 max-w-[34ch] text-sm text-dim">Solana perps with private positions. Devnet only.</p>
          </div>
          <FooterCol title="Product" links={[["/trade", "Trade"], ["/people", "People"], ["/security", "Security"], ["/private", "Private"], ["/docs", "Docs"]]} />
          <FooterCol
            title="Resources"
            links={[[REPO_URL, "GitHub"], ["/docs", "Docs"], ["/docs#privacy", "How privacy works"], ["https://pyth.network", "Pyth Network"], ["https://www.helius.dev", "Helius"]]}
          />
          <div>
            <h4 className="text-sm font-semibold text-ink">Hackathon</h4>
            <p className="mt-2 text-sm text-dim">
              Built by <strong className="text-ink">Mateen Abbas</strong> for the Solana Foundation Perps &amp; Prediction Markets hackathon.
            </p>
          </div>
        </div>
        <div className="border-t border-line/70">
          <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-2 px-4 py-4 text-xs text-dim sm:px-5">
            <span>Devnet test money only. Not financial advice.</span>
            <span>{APP_NAME} · Solana Devnet</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h4 className="text-sm font-semibold text-ink">{title}</h4>
      <ul className="mt-2 space-y-0.5">
        {links.map(([href, label]) => (
          <li key={label}>
            {href.startsWith("http") ? (
              <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[36px] items-center text-sm text-dim hover:text-accent-deep">
                {label}
              </a>
            ) : (
              <Link href={href} className="inline-flex min-h-[36px] items-center text-sm text-dim hover:text-accent-deep">
                {label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
