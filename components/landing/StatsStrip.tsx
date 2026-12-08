import { LIVE_MARKET_COUNT } from "@/lib/market-list";

interface StatItem {
  id: string;
  value: string;
  label: string;
  note: string;
  accent?: boolean;
}

const STATS: StatItem[] = [
  { id: "markets", value: String(LIVE_MARKET_COUNT), label: "Live markets", note: "Each with its own pool", accent: true },
  { id: "latency", value: "~200ms", label: "Fast trade", note: "Private ~130–250 ms · ~10 ms block · ~1.3s on Solana" },
  { id: "leverage", value: "10x", label: "Max leverage", note: "SOL, BTC, ETH · others 3x–5x" },
  { id: "fee", value: "0.1%", label: "Open / close fee", note: "On open and close" },
  { id: "guard", value: "60s", label: "Max price age", note: "Checked on-chain" },
  { id: "privacy", value: "4", label: "Profile settings", note: "Who can see your profile", accent: true },
];

/** Exchange parameters in a row of small studio cards. Fixed values from the program and lib/markets.json. */
export function StatsStrip() {
  return (
    <section aria-label="Exchange parameters" className="mx-auto max-w-7xl px-4 sm:px-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {STATS.map((s) => (
          <div key={s.id} className="studio-card p-4">
            <p className={`font-mono text-2xl font-medium ${s.accent ? "text-accent-deep" : "text-ink"}`}>{s.value}</p>
            <p className="mt-1 text-sm font-semibold text-ink">{s.label}</p>
            <p className="mt-0.5 text-xs leading-snug text-dim">{s.note}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
