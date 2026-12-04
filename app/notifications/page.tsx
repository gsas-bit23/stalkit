"use client";
import { useApp } from "@/components/app-state";
import { ago, Button, Card, Empty, Gate, Wallet } from "@/components/ui";

const TEXT: Record<string, string> = { profile_view: "just viewed your profile", profile_view_blocked: "tried to view your profile and was blocked", follow: "followed you", message: "sent you a message" };

export default function Notifications() {
  const { inbox, get, refreshInbox } = useApp();
  const unread = inbox?.notifications.some((n) => !n.read);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold">Notifications</h1>
      <Gate social why="Sign in to see who viewed your profile.">
        <Card title="Recent" aside={unread && <Button tone="ghost" onClick={async () => { await get("/api/inbox", { method: "POST" }); await refreshInbox(); }}>Mark all read</Button>}>
          {inbox && !inbox.notifications.length && <Empty>Nothing yet. You will see profile views, follows and messages here.</Empty>}
          <ul>{inbox?.notifications.map((n) => (
            <li key={n.id} className="flex items-center gap-3 border-t border-line py-3.5 text-sm">
              <span className={`size-2 shrink-0 rounded-full ${n.read ? "" : "bg-accent"}`} aria-label={n.read ? undefined : "Unread"} />
              <span className="flex-1">Wallet <Wallet a={n.actor} /> {TEXT[n.kind] ?? n.kind}</span><span className="text-dim">{ago(n.created_at)}</span>
            </li>))}
          </ul>
        </Card>
      </Gate>
    </div>
  );
}
