import Link from "next/link";
import type { ReactNode } from "react";
import { LIVE_MARKET_COUNT } from "@/lib/market-list";

interface Chapter {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  badges: string[];
  ctaLabel: string;
  ctaHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  visual: ReactNode;
  caption: string;
}

const Row = ({ k, v, tone = "ink" }: { k: string; v: string; tone?: "ink" | "accent" | "up" }) => (
  <div className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-panel px-3.5 py-2.5 text-sm">
    <span className="text-dim">{k}</span>
    <span className={`font-mono text-xs font-medium ${tone === "accent" ? "text-accent-deep" : tone === "up" ? "text-up" : "text-ink"}`}>{v}</span>
  </div>
);

/** Small UI sketches in the app's own style: what each feature looks like, not real data. */
const SocialVisual = (
  <div className="space-y-2.5" aria-hidden="true">
    <Row k="A trader viewed your profile" v="just now" tone="accent" />
    <Row k="New follower" v="2m ago" />
    <Row k="Message from a trader" v="5m ago" />
    <Row k="Profile visibility" v="Followers only" tone="up" />
  </div>
);

const PrivateVisual = (
  <div className="grid gap-2.5 sm:grid-cols-2" aria-hidden="true">
    <div className="rounded-2xl border border-accent/25 bg-raised/70 p-4">
      <p className="text-sm font-semibold text-accent-deep">Hidden</p>
      <ul className="mt-2 space-y-1.5 font-mono text-xs text-dim">
        <li>Size · ••••</li>
        <li>Side · ••••</li>
        <li>Entry · ••••</li>
        <li>PnL · ••••</li>
      </ul>
    </div>
    <div className="rounded-2xl border border-line bg-panel p-4">
      <p className="text-sm font-semibold text-ink">Public</p>
      <ul className="mt-2 space-y-1.5 font-mono text-xs text-dim">
        <li>Wallet</li>
        <li>Deposits</li>
        <li>Withdrawals</li>
      </ul>
    </div>
  </div>
);

const RescueVisual = (
  <img
    src="/art/studio-asset-960.webp"
    srcSet="/art/studio-asset-480.webp 480w, /art/studio-asset-960.webp 960w"
    sizes="(max-width: 1024px) 260px, 320px"
    alt=""
    width={960}
    height={960}
    loading="lazy"
    decoding="async"
    className="mx-auto h-56 w-auto object-contain drop-shadow-[0_14px_20px_rgba(45,31,112,0.16)] sm:h-64"
  />
);

const CHAPTERS: Chapter[] = [
  {
    id: "chapter-social",
    eyebrow: "01 · Social perps",
    title: "Follow traders. Know who looked.",
    body: "Profiles, follows and messages. Get told when someone views you.",
    badges: ["Solana · Standard", `${LIVE_MARKET_COUNT} markets`],
    ctaLabel: "Explore traders",
    ctaHref: "/people",
    secondaryLabel: "Learn more",
    secondaryHref: "/docs#social",
    visual: SocialVisual,
    caption: "Sign to view · free, no transaction",
  },
  {
    id: "chapter-private",
    eyebrow: "02 · Private mode",
    title: "Positions hidden on-chain.",
    body: "Size, side, entry and PnL stay hidden. Your wallet stays public.",
    badges: ["MagicBlock · Private", "Devnet"],
    ctaLabel: "Trade privately",
    ctaHref: "/trade?mode=private",
    secondaryLabel: "What is private",
    secondaryHref: "/docs#privacy",
    visual: PrivateVisual,
    caption: "Private mode hides positions, not wallets",
  },
  {
    id: "chapter-speed",
    eyebrow: "03 · Fast & rescue",
    title: "Fast execution. Backup rescue.",
    body: "~200 ms trades, send positions, and a backup wallet that rescues you.",
    badges: ["Solana · Standard", "MagicBlock · Fast"],
    ctaLabel: "Launch app",
    ctaHref: "/trade",
    secondaryLabel: "Learn more",
    secondaryHref: "/docs#backup",
    visual: RescueVisual,
    caption: "One-transaction rescue to your backup",
  },
];

/** The three feature chapters, as Soft Studio cards that alternate copy and visual. */
export function ChapterStack() {
  return (
    <section id="chapters" aria-label="Features" className="mx-auto max-w-7xl scroll-mt-24 space-y-5 px-4 sm:px-5">
      {CHAPTERS.map((c, i) => (
        <article key={c.id} id={c.id} className="studio-card grid items-center gap-6 overflow-hidden p-6 sm:p-8 lg:grid-cols-2 lg:gap-10">
          <div className={i % 2 ? "lg:order-2" : ""}>
            <p className="text-xs font-semibold tracking-wide text-accent-deep uppercase">{c.eyebrow}</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">{c.title}</h2>
            <p className="mt-3 max-w-md text-base leading-relaxed text-dim">{c.body}</p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {c.badges.map((b) => (
                <span key={b} className="inline-flex items-center rounded-full border border-line bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">
                  {b}
                </span>
              ))}
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href={c.ctaHref} className="studio-btn studio-btn-primary inline-flex min-h-[44px] items-center rounded-full px-5 text-sm font-semibold">
                {c.ctaLabel}
              </Link>
              <Link href={c.secondaryHref} className="inline-flex min-h-[44px] items-center px-2 text-sm font-semibold text-accent-deep hover:underline">
                {c.secondaryLabel} →
              </Link>
            </div>
          </div>
          <figure className={`rounded-3xl border border-line/80 bg-gradient-to-br from-bg via-[#FAF8FF] to-raised/80 p-4 sm:p-6 ${i % 2 ? "lg:order-1" : ""}`}>
            {c.visual}
            <figcaption className="mt-3 text-center text-xs text-dim">{c.caption}</figcaption>
          </figure>
        </article>
      ))}
    </section>
  );
}
