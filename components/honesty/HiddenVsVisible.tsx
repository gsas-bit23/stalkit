import { Card } from "@/components/ui";
import styles from "./honesty.module.css";

const HIDDEN_ITEMS: { label: string; detail: string }[] = [
  {
    label: "Open position details",
    detail: "Size, side (long/short), entry price, margin, liquidation price, and live PnL return null to non-members on the TEE.",
  },
  {
    label: "In-session free collateral & trade contents",
    detail: "Private trades appear as redacted shells (0 keys, 0 instructions, 0 logs) to wallets not on your permission list.",
  },
  {
    label: "Private balance send amounts",
    detail: "Inside the Helius Privacy Rings balance below, transfer amounts—and your balance once you send or receive—are hidden.",
  },
  {
    label: "Direct PDA derivation from your wallet",
    detail: "Private position slots use non-derivable hashes and are created by your session key, weakening the wallet-to-slot link.",
  },
];

const VISIBLE_ITEMS: { label: string; detail: string }[] = [
  {
    label: "Your wallet address & that you use Stalkit",
    detail: "Your main wallet, trading account, backup wallet, and session-key approvals are public on Solana L1.",
  },
  {
    label: "Deposits, withdrawals & session boundaries",
    detail: "Every deposit or withdrawal (trading account or private balance) and every delegation/undelegation tx is public, showing when sessions start and end.",
  },
  {
    label: "Net result at exit & private balance counterparties",
    detail: "Closing a private session reveals your net collateral change and per-market pool deltas on Solana. Private balance sends still show sender and receiver wallets.",
  },
  {
    label: "Emergency rescues & TEE timestamps",
    detail: "Redacted TEE transactions still show that activity happened and when. If your backup rescues you mid-session, rescued positions move to Solana in plaintext.",
  },
];

export function HiddenVsVisible() {
  return (
    <Card
      title="What’s hidden, and what’s still visible"
      aside={
        <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-xs font-medium text-dim">
          Verified on devnet
        </span>
      }
      className={styles.sectionFade}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-accent/25 bg-raised/45 p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="inline-flex size-6 items-center justify-center rounded-full bg-accent/15 text-xs font-bold text-accent-deep">
              ✓
            </span>
            <h3 className="text-base font-bold text-ink">Hidden from public observers</h3>
          </div>
          <ul className="space-y-2.5 text-sm leading-relaxed text-dim">
            {HIDDEN_ITEMS.map((item) => (
              <li key={item.label} className="rounded-xl border border-line/70 bg-panel/90 px-3.5 py-2.5">
                <span className="font-semibold text-ink">{item.label}:</span> {item.detail}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-warn/30 bg-[#FFFBF2] p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="inline-flex size-6 items-center justify-center rounded-full bg-warn/15 text-xs font-bold text-[#8F5A0E]">
              !
            </span>
            <h3 className="text-base font-bold text-ink">Still visible on-chain</h3>
          </div>
          <ul className="space-y-2.5 text-sm leading-relaxed text-dim">
            {VISIBLE_ITEMS.map((item) => (
              <li key={item.label} className="rounded-xl border border-warn/20 bg-panel/95 px-3.5 py-2.5">
                <span className="font-semibold text-ink">{item.label}:</span> {item.detail}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}
