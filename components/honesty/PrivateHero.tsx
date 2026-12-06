import Link from "next/link";
import { DecryptText } from "@/components/landing/DecryptText";
import { ModeBadge } from "./ModeBadge";
import styles from "./honesty.module.css";

export function PrivateHero() {
  return (
    <section
      className={`studio-card relative overflow-hidden bg-gradient-to-br from-panel via-[#FAF8FF] to-raised/90 p-6 sm:p-8 ${styles.sectionFade}`}
    >
      <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 max-w-2xl">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <ModeBadge mode="private" />
            <span className="inline-flex items-center rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-medium text-dim">
              Intel TDX · Devnet
            </span>
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
            <DecryptText
              text="Your positions, your call who sees them."
              className={styles.decryptLight}
            />
          </h1>

          <p className="mt-3 max-w-xl text-sm leading-relaxed text-dim sm:text-base">
            Trade perpetuals inside an attested private rollup so size, side, entry, margin, liquidation price, and PnL
            stay off public explorers while your session runs—then grant read access only to wallets you pick.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link
              href="/trade?mode=private"
              className="studio-btn studio-btn-primary inline-flex min-h-[44px] items-center justify-center rounded-full px-6 py-2.5 text-sm font-semibold"
            >
              Trade privately
            </Link>
            <a
              href="#how-it-works"
              className="studio-btn studio-btn-plain inline-flex min-h-[44px] items-center justify-center rounded-full px-5 py-2.5 text-sm font-semibold"
            >
              How it works
            </a>
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-2.5 rounded-2xl border border-line/80 bg-panel/85 p-3.5 text-xs md:w-64 md:grid-cols-1">
          <div className="rounded-xl border border-accent/20 bg-raised/60 px-3 py-2.5">
            <p className="font-semibold text-accent-deep">Hidden in session</p>
            <p className="mt-0.5 font-mono text-[11px] text-dim">Size · Side · Entry · PnL</p>
          </div>
          <div className="rounded-xl border border-line bg-bg/80 px-3 py-2.5">
            <p className="font-semibold text-ink">Always honest</p>
            <p className="mt-0.5 text-[11px] text-dim">Wallet &amp; session txs stay public on Solana</p>
          </div>
        </div>
      </div>
    </section>
  );
}
