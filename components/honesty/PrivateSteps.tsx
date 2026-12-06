import Link from "next/link";
import { Card } from "@/components/ui";
import styles from "./honesty.module.css";

const STEPS = [
  {
    num: "01",
    title: "Pick Private in the trade ticket",
    body: "Open Trade, choose MagicBlock · Private in the Execution panel, and click Start private session. Your trading account delegates to the Intel TDX enclave.",
    cta: { label: "Open Trade in Private mode", href: "/trade?mode=private" },
  },
  {
    num: "02",
    title: "Sign once for a session key",
    body: "Approve a browser-local session key and sign the TEE auth challenge. Trades execute in one click (~600 ms) and your main wallet never directly creates position slots.",
    cta: { label: "Manage session key", href: "/security" },
  },
  {
    num: "03",
    title: "Choose who can look (optional)",
    body: "Keep positions strictly to yourself, or add up to 8 viewer wallets in Profile → Sync to chain. Revoke a viewer anytime and their reads return null again.",
    cta: { label: "Set viewers in Profile", href: "/profile" },
  },
];

export function PrivateSteps() {
  return (
    <div id="how-it-works" className={styles.chapterAnchor}>
      <Card
        title="How to turn it on"
        aside={<span className="font-mono text-xs text-dim">3 steps · no new wallet</span>}
        className={styles.sectionFade}
      >
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step) => (
            <li
              key={step.num}
              className="flex flex-col justify-between rounded-2xl border border-line/80 bg-bg/70 p-4 sm:p-5"
            >
              <div>
                <span className="mb-3 inline-flex items-center rounded-full bg-raised px-2.5 py-0.5 font-mono text-xs font-bold text-accent-deep">
                  {step.num}
                </span>
                <h3 className="text-base font-bold text-ink">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-dim">{step.body}</p>
              </div>
              <div className="mt-3 pt-1">
                <Link
                  href={step.cta.href}
                  className="inline-flex min-h-[44px] items-center text-xs font-semibold text-accent-deep underline decoration-accent/40 underline-offset-4 transition-colors hover:text-ink"
                >
                  {step.cta.label} →
                </Link>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
