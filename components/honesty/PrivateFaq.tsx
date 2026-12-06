import { Card } from "@/components/ui";
import styles from "./honesty.module.css";

const FAQS: { q: string; a: string }[] = [
  {
    q: "Does Private mode hide my wallet address?",
    a: "No. Your Solana wallet address, deposits, withdrawals, backup setup, and delegation transactions remain public on Solana L1. Private mode hides your open position details while the session runs and weakens the wallet-to-slot link with non-derivable slot PDAs, but it does not make your wallet invisible.",
  },
  {
    q: "Who can read my private positions during a session?",
    a: "Only wallets on the slot’s TEE permission list: your main wallet, your backup wallet (so emergency rescue always works), the liquidation keeper (so unhealthy positions can be closed), your active session key, and up to 8 viewer wallets you explicitly sync from your Profile.",
  },
  {
    q: "What becomes public when I exit a private session?",
    a: "The program refuses to exit while any private position is still open, so open positions never snapshot to Solana in plaintext. Once you close your positions and settle back to Solana, slots land zeroed with no owner—only your net collateral balance and per-market pool deltas become public.",
  },
  {
    q: "How do liquidations work if positions are hidden?",
    a: "Liquidations are permissionless in every mode. The member keeper can monitor private slots directly; any other wallet can also submit a blind liquidation attempt against a candidate slot, receiving only a uniform NotLiquidatable error on a miss (learning 1 bit per attempt) or earning the liquidation fee if the position is actually underwater.",
  },
  {
    q: "Can my backup wallet still rescue me during a private session?",
    a: "Yes. Backup rescue works mid-session in Standard, Fast, and Private modes. Because your backup wallet is always included in the TEE permission list, it can trigger an emergency rescue immediately. By design, rescued positions move to Solana in plaintext so your backup wallet can close or manage them. Note: a backup wallet cannot rescue a Helius Private balance.",
  },
  {
    q: "What is the difference between MagicBlock · Private and Private balance?",
    a: "MagicBlock · Private hides your open perp positions (size, side, entry, margin, liquidation price, PnL) inside an attested Intel TDX rollup while you trade. Private balance (powered by Helius Privacy Rings) hides the amount of a private transfer between two traders—sender and receiver wallets stay visible, and deposits or withdrawals to and from the private balance are public.",
  },
];

export function PrivateFaq() {
  return (
    <div className={`space-y-5 ${styles.sectionFade}`}>
      <section className="studio-card border-warn/35 bg-[#FFFBF2] p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-2xl bg-warn/15 font-mono text-sm font-bold text-[#8F5A0E]">
            !
          </span>
          <div>
            <h2 className="text-lg font-bold text-ink">Privacy for positions, not invisibility</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-dim">
              Neither <b className="font-semibold text-ink">MagicBlock · Private</b> nor{" "}
              <b className="font-semibold text-ink">Private balance</b> turns your wallet invisible. Public observers can
              still see that your wallet uses Stalkit, when you start or end a session, every deposit and withdrawal,
              and which wallets interact with a private balance. Non-derivable position slots and session keys weaken
              on-chain linking, not erase it—and position privacy relies on MagicBlock’s Intel TDX hardware and
              operator on devnet.
            </p>
          </div>
        </div>
      </section>

      <Card title="Honest answers (FAQ)">
        <div className="space-y-2.5">
          {FAQS.map((item) => (
            <details key={item.q} className={styles.faqItem}>
              <summary className={styles.faqSummary}>
                <span className="text-sm sm:text-base">{item.q}</span>
                <span className={styles.faqChevron} aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                    <path
                      d="M3 5.25L7 9.25L11 5.25"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </summary>
              <div className="px-5 pb-4 text-sm leading-relaxed text-dim">{item.a}</div>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}
