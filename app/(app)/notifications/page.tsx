"use client";
import { useApp, type Notification } from "@/components/app-state";
import { ago, Button, Card, Empty, Gate, Wallet } from "@/components/ui";
import { explorerTx } from "@/lib/config";

const TEXT: Record<string, string> = {
  profile_view: "just viewed your profile",
  profile_view_blocked: "tried to view your profile and was blocked",
  follow: "followed you",
  message: "sent you a message",
};
/** Read from the chain. `{w}` is the other wallet. */
const CHAIN: Record<string, (position: string) => string> = {
  position_opened: (p) => `You opened ${p}`,
  position_received: (p) => `{w} sent you ${p}`,
  position_sent: (p) => `You sent ${p} to your backup wallet {w}`,
  transfer_proposed: (p) => `{w} wants to send you ${p}. Accept it on the Trade page`,
  transfer_started: (p) => `You started sending ${p} to {w}. If this was not you, cancel it or rescue your funds now`,
  rescued: () => "Your funds were moved to your backup wallet {w}",
  rescue_received: () => "Funds from {w} were rescued to this wallet",
  liquidated: (p) => `{w} liquidated ${p} of yours`,
};

function Text({ n }: { n: Notification }) {
  const chain = CHAIN[n.kind];
  if (!chain) return <>Wallet <Wallet a={n.actor} /> {TEXT[n.kind] ?? n.kind}</>;
  const [before, after] = chain(n.payload?.symbol ? `a ${n.payload.symbol} position` : "a position").split("{w}");
  return (
    <>
      {before}
      {after !== undefined && <Wallet a={n.actor} />}
      {after}
      {n.payload?.sig && (
        <>{" "}
          <a className="font-semibold text-accent-deep underline underline-offset-2" href={explorerTx(n.payload.sig)} target="_blank" rel="noreferrer">
            View
          </a>
        </>
      )}
    </>
  );
}

export default function Notifications() {
  const { inbox, get, refreshInbox } = useApp();
  const unread = inbox?.notifications.some((n) => !n.read);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">Notifications</h1>
        <p className="mt-1 text-sm text-dim">Profile views, follows, messages, and on-chain position alerts.</p>
      </div>
      <Gate social why="Sign in to see who viewed your profile.">
        <Card
          title="Recent"
          aside={unread && (
            <Button tone="ghost" onClick={async () => { await get("/api/inbox", { method: "POST" }); await refreshInbox(); }}>
              Mark all read
            </Button>
          )}
        >
          {inbox && !inbox.notifications.length && (
            <Empty>Nothing yet. You will see profile views, follows, messages and anything that happens to your positions here.</Empty>
          )}
          <ul className="space-y-1.5">
            {inbox?.notifications.map((n) => (
              <li
                key={n.id}
                className={`animate-fade-up flex items-center gap-3 rounded-2xl border px-4 py-3.5 text-sm transition-colors ${
                  n.read
                    ? "border-transparent bg-bg/50"
                    : "border-accent/25 bg-raised/70"
                }`}
              >
                <span className={`size-2.5 shrink-0 rounded-full ${n.read ? "bg-line" : "bg-accent"}`} aria-label={n.read ? undefined : "Unread"} />
                <span className="flex-1 text-ink"><Text n={n} /></span>
                <span className="whitespace-nowrap text-xs text-dim">{ago(n.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </Gate>
    </div>
  );
}
