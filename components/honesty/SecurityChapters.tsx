"use client";
import { useApp } from "@/components/app-state";
import { Card } from "@/components/ui";
import { ModeBadge } from "./ModeBadge";
import styles from "./honesty.module.css";

const CHAPTERS = [
  { id: "chapter-01", num: "01", title: "Keys & backup rescue" },
  { id: "chapter-02", num: "02", title: "Session key limits" },
  { id: "chapter-03", num: "03", title: "Prices, liquidations & trust" },
];

const TRUST_ITEMS: { title: string; detail: string; badge: string }[] = [
  {
    title: "Program upgrade authority",
    badge: "Single key",
    detail:
      "The devnet program is currently controlled by a single deployer upgrade key (3n4X…ci7h) rather than a multisig or immutable deploy.",
  },
  {
    title: "MagicBlock operator & TEE hardware",
    badge: "ER & Private",
    detail:
      "Fast and Private sessions rely on MagicBlock’s rollup operator, its Intel TDX enclave hardware for private reads, and its Real-Time Oracle pusher (MPUxHC…ZnEA) for ER prices.",
  },
  {
    title: "Supabase social layer & RPC proxy",
    badge: "Off-chain",
    detail:
      "Profiles, follows, viewer lists, and server-side Helius RPC proxying run off-chain. They affect discovery and viewer syncing, but cannot sign transactions or move funds.",
  },
  {
    title: "Devnet hackathon software",
    badge: "Test tokens",
    detail:
      "Stalkit runs on Solana devnet with test mUSDC and has not undergone a third-party security audit.",
  },
];

export function SecurityChapters() {
  const { transferDelay, backupDelay } = useApp();
  const transferMins = Math.round(transferDelay / 60) || 1;
  const backupMins = Math.round(backupDelay / 60) || 1;

  return (
    <div className={`grid gap-6 lg:grid-cols-[230px_minmax(0,1fr)] lg:items-start ${styles.sectionFade}`}>
      {/* Mobile jump pills */}
      <nav
        aria-label="Security chapters"
        className="flex flex-wrap gap-2 lg:hidden"
      >
        {CHAPTERS.map((c) => (
          <a
            key={c.id}
            href={`#${c.id}`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-line bg-panel px-3.5 py-2 text-xs font-semibold text-ink shadow-xs transition-colors hover:border-accent/40 hover:bg-raised"
          >
            <span className="font-mono text-accent-deep">{c.num}</span>
            <span>{c.title}</span>
          </a>
        ))}
      </nav>

      {/* Desktop sticky chapter index */}
      <aside className="hidden lg:sticky lg:top-24 lg:block">
        <div className="studio-card p-4">
          <p className="mb-2.5 px-2 text-xs font-semibold uppercase tracking-wide text-dim">
            How Stalkit stays safe
          </p>
          <nav aria-label="Security chapters" className="space-y-1">
            {CHAPTERS.map((c) => (
              <a key={c.id} href={`#${c.id}`} className={styles.chapterNavLink}>
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-raised font-mono text-[11px] font-bold text-accent-deep">
                  {c.num}
                </span>
                <span className="font-medium">{c.title}</span>
              </a>
            ))}
          </nav>
          <div className="mt-3 border-t border-line pt-3">
            <a href="#security-settings" className={styles.chapterNavLink}>
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-bg font-mono text-[11px] font-bold text-dim">
                ↑
              </span>
              <span className="font-medium">Your live controls</span>
            </a>
          </div>
        </div>
      </aside>

      {/* Chapters */}
      <div className="min-w-0 space-y-6">
        {/* Chapter 01 */}
        <div id="chapter-01" className={styles.chapterAnchor}>
          <Card
            title="Keys, backup wallet & rescue timelock"
            aside={
              <span className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-xs font-bold text-accent-deep">
                01
              </span>
            }
          >
            <p className="text-sm leading-relaxed text-dim">
              Your main wallet stays non-custodial. Adding a backup wallet (such as a hardware wallet stored separately)
              puts a mandatory timelock in front of every exit path so a compromised hot key cannot drain your account
              before you react.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-line/80 bg-bg/70 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">Withdrawals &amp; transfers</p>
                <p className="mt-1 font-mono text-2xl font-bold text-ink">{transferMins} min lock</p>
                <p className="mt-1.5 text-xs leading-relaxed text-dim">
                  Withdrawing collateral or transferring a position starts a countdown. Your backup wallet can cancel it
                  or pull everything to safety in one transaction.
                </p>
              </div>
              <div className="rounded-2xl border border-line/80 bg-bg/70 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">Backup wallet changes</p>
                <p className="mt-1 font-mono text-2xl font-bold text-ink">{backupMins} min lock</p>
                <p className="mt-1.5 text-xs leading-relaxed text-dim">
                  A thief cannot silently swap or remove your backup wallet—changes wait out the timelock and alert the
                  current backup.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-line/80 bg-raised/35 p-4">
              <p className="text-sm font-semibold text-ink">Rescue works in every execution mode</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <ModeBadge mode="standard" />
                <ModeBadge mode="fast" />
                <ModeBadge mode="private" />
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-dim">
                Mid-session rescue works on Solana L1, public ER, and Private TEE sessions. During an emergency rescue
                from <b className="font-semibold text-ink">MagicBlock · Private</b>, rescued positions settle to Solana
                in plaintext by design so your backup wallet can manage or close them immediately. Note: a backup wallet
                cannot rescue a Helius Private balance.
              </p>
            </div>
          </Card>
        </div>

        {/* Chapter 02 */}
        <div id="chapter-02" className={styles.chapterAnchor}>
          <Card
            title="Session key (agent wallet) limits"
            aside={
              <span className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-xs font-bold text-accent-deep">
                02
              </span>
            }
          >
            <p className="text-sm leading-relaxed text-dim">
              1-click trading delegates limited signing power to a temporary key stored only in your browser, bounded by
              an expiry (15 min, 1 hour, or 24 hours) and an optional max margin cap per trade. Limits are enforced
              on-chain by the program, not just the UI.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-up/25 bg-[#EBFBF4]/55 p-4">
                <h3 className="text-sm font-bold text-ink">What a session key can do</h3>
                <ul className="mt-2.5 space-y-1.5 text-sm text-dim">
                  <li>• Open positions (within your per-trade margin cap)</li>
                  <li>• Close open positions</li>
                  <li>• Add or adjust margin on positions</li>
                  <li>• Create &amp; delegate private position slots</li>
                </ul>
              </div>

              <div className="rounded-2xl border border-down/25 bg-[#FFF5F7] p-4">
                <h3 className="text-sm font-bold text-ink">Hard-blocked on-chain</h3>
                <ul className="mt-2.5 space-y-1.5 text-sm text-dim">
                  <li>• Can never withdraw collateral</li>
                  <li>• Can never transfer or accept positions</li>
                  <li>• Can never set, change, or remove your backup wallet</li>
                  <li>• Stops working immediately on expiry or revocation</li>
                </ul>
              </div>
            </div>
          </Card>
        </div>

        {/* Chapter 03 */}
        <div id="chapter-03" className={styles.chapterAnchor}>
          <Card
            title="Prices, liquidations & what you trust"
            aside={
              <span className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-xs font-bold text-accent-deep">
                03
              </span>
            }
          >
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-line/80 bg-bg/70 p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">Prices on Solana L1</h3>
                    <ModeBadge mode="standard" />
                  </div>
                  <p className="text-xs leading-relaxed text-dim">
                    Every real market reads trustless Pyth Solana Receiver (<span className="font-mono">PriceUpdateV2</span>)
                    accounts verified directly on-chain: full verification level, feed ID match, age ≤ 60 s, and
                    confidence ≤ 1%. No Stalkit server signs real-market prices.
                  </p>
                </div>

                <div className="rounded-2xl border border-line/80 bg-bg/70 p-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">Prices in ER / TEE</h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ModeBadge mode="fast" />
                      <ModeBadge mode="private" />
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-dim">
                    Inside MagicBlock rollups, Lazer-configured markets read MagicBlock’s Real-Time Oracle pushed by{" "}
                    <span className="font-mono">MPUxHC…ZnEA</span> (which does not verify Pyth Lazer signatures
                    on-chain), and remaining markets fall back to cloned L1 Pyth accounts.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-line/80 bg-bg/70 p-4">
                <h3 className="text-sm font-bold text-ink">Permissionless liquidations</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-dim">
                  Any wallet can liquidate an unhealthy position on L1 or inside an ER/TEE and earn the liquidation fee
                  directly into its Trader collateral. On <b className="font-semibold text-ink">MagicBlock · Private</b>{" "}
                  slots, non-members cannot read position accounts or simulation logs; a blind liquidation attempt
                  receives a uniform <span className="font-mono text-xs text-ink">NotLiquidatable</span> error on every
                  miss, learning only 1 bit per transaction.
                </p>
              </div>

              <div className="rounded-2xl border border-warn/30 bg-[#FFFBF2] p-4 sm:p-5">
                <h3 className="text-base font-bold text-ink">What you still trust</h3>
                <p className="mt-1 text-xs leading-relaxed text-dim">
                  We don’t claim zero trust where trust still exists. Today on devnet, you rely on:
                </p>
                <ul className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {TRUST_ITEMS.map((item) => (
                    <li key={item.title} className="rounded-xl border border-warn/20 bg-panel/95 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-ink">{item.title}</span>
                        <span className="shrink-0 whitespace-nowrap rounded-full bg-[#FFF4E2] px-2 py-0.5 text-[11px] font-semibold text-[#8F5A0E]">
                          {item.badge}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-dim">{item.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
