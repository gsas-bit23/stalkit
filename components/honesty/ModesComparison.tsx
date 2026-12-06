import { Card } from "@/components/ui";
import type { ExecutionMode } from "@/lib/private-er";
import { ModeBadge } from "./ModeBadge";
import styles from "./honesty.module.css";

interface ModeSpec {
  mode: ExecutionMode;
  venue: string;
  speed: string;
  visibility: string;
  priceSource: string;
  trust: string;
  rescue: string;
}

const MODES: ModeSpec[] = [
  {
    mode: "standard",
    venue: "Solana L1 (devnet)",
    speed: "~1.3 s median (Solana L1)",
    visibility: "Public on-chain — anyone can read positions and trade history.",
    priceSource: "Trustless Pyth Solana Receiver (PriceUpdateV2 verified on-chain; no Stalkit server).",
    trust: "Solana validators, Pyth network, and single devnet program upgrade key.",
    rescue: "Yes — backup wallet cancels or rescues positions and collateral with timelock.",
  },
  {
    mode: "fast",
    venue: "MagicBlock Ephemeral Rollup (devnet-as)",
    speed: "~600 ms end-to-end (~10 ms ER block)",
    visibility: "Public on the ER — sub-second execution, but anyone can inspect open positions.",
    priceSource: "MagicBlock Real-Time Oracle (plus cloned L1 Pyth accounts for non-Lazer feeds).",
    trust: "MagicBlock ER operator, MagicBlock oracle pusher, and devnet upgrade key.",
    rescue: "Yes — mid-session emergency rescue pulls positions and collateral back to backup.",
  },
  {
    mode: "private",
    venue: "MagicBlock Private ER on Intel TDX TEE (devnet-tee)",
    speed: "~600 ms end-to-end (~10 ms ER block)",
    visibility: "Hidden from public observers. Readable by you, backup wallet, liquidation keeper, session key, and up to 8 chosen viewers.",
    priceSource: "MagicBlock Real-Time Oracle inside the TEE (plus cloned L1 Pyth accounts).",
    trust: "MagicBlock TEE hardware & operator, MagicBlock oracle pusher, and devnet upgrade key.",
    rescue: "Yes — mid-session rescue works; rescued positions settle to Solana in plaintext so backup can manage them.",
  },
];

const ROWS: { key: keyof Omit<ModeSpec, "mode">; label: string }[] = [
  { key: "venue", label: "Venue" },
  { key: "speed", label: "Speed" },
  { key: "visibility", label: "Who can see your position" },
  { key: "priceSource", label: "Price source" },
  { key: "trust", label: "What you trust" },
  { key: "rescue", label: "Backup rescue" },
];

export function ModesComparison() {
  return (
    <Card
      title="Three ways to trade, three stories on-chain"
      aside={
        <span className="text-xs font-medium text-dim">Switch modes anytime in the trade ticket</span>
      }
      className={styles.sectionFade}
    >
      <p className="mb-5 max-w-2xl text-sm leading-relaxed text-dim">
        Every mode uses the same Stalkit program and supports backup wallet rescue. Pick the trade-off between
        trustless L1 settlement, public sub-second speed, and attested TEE position privacy.
      </p>

      {/* Mobile: stacked cards (< 768px) */}
      <div className="grid gap-4 md:hidden">
        {MODES.map((m) => (
          <article
            key={m.mode}
            className={`rounded-2xl border p-4 ${
              m.mode === "private"
                ? "border-accent/35 bg-raised/35"
                : "border-line bg-bg/65"
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <ModeBadge mode={m.mode} />
              <span className="font-mono text-xs text-dim">{m.speed}</span>
            </div>
            <dl className="space-y-2.5 text-sm">
              {ROWS.filter((r) => r.key !== "speed").map((row) => (
                <div key={row.key} className="border-t border-line/60 pt-2 first:border-t-0 first:pt-0">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-dim">{row.label}</dt>
                  <dd className="mt-0.5 text-sm leading-relaxed text-ink">{m[row.key]}</dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </div>

      {/* Desktop / tablet: comparison table (>= 768px) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="w-44 py-3 pr-4 text-xs font-semibold uppercase tracking-wide text-dim">
                Property
              </th>
              {MODES.map((m) => (
                <th
                  key={m.mode}
                  className={`px-4 py-3 align-middle ${
                    m.mode === "private" ? "rounded-t-2xl bg-raised/45" : ""
                  }`}
                >
                  <ModeBadge mode={m.mode} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {ROWS.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="py-3.5 pr-4 align-top font-semibold text-ink">
                  {row.label}
                </th>
                {MODES.map((m) => (
                  <td
                    key={m.mode}
                    className={`px-4 py-3.5 align-top leading-relaxed text-dim ${
                      m.mode === "private" ? "bg-raised/30 text-ink" : ""
                    }`}
                  >
                    {row.key === "speed" ? (
                      <span className="font-mono text-xs font-medium text-ink">{m[row.key]}</span>
                    ) : (
                      m[row.key]
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
