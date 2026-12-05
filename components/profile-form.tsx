"use client";
import { useState } from "react";
import { useApp, type Profile } from "./app-state";
import { Button, Card, Field } from "./ui";

export const VISIBILITY = {
  public: ["Everyone", "Anyone who signs to view"], followers: ["My followers", "Wallets that follow you"],
  following: ["People I follow", "Only wallets you chose to follow"], private: ["Only me", "Nobody else can view it here"],
} as const;

export function ProfileForm({ initial }: { initial: Profile }) {
  const { act, refreshInbox, setToast } = useApp();
  const [f, set] = useState({ display_name: initial.display_name ?? "", bio: initial.bio ?? "", visibility: initial.visibility });
  return (
    <Card title="Your profile">
      <div className="space-y-4">
        <Field label="Name" maxLength={40} value={f.display_name} onChange={(e) => set({ ...f, display_name: e.target.value })} />
        <Field label="Bio" maxLength={280} value={f.bio} onChange={(e) => set({ ...f, bio: e.target.value })} />
        <fieldset><legend className="mb-2 text-sm text-dim">Who can see your profile in this app, including your positions, mainnet portfolio and history</legend>
          <div className="grid gap-2 sm:grid-cols-2">{Object.entries(VISIBILITY).map(([k, [name, hint]]) => (
            <label key={k} className={`cursor-pointer rounded-lg border p-3 ${f.visibility === k ? "border-accent bg-raised" : "border-line"}`}>
              <input type="radio" name="visibility" className="sr-only" checked={f.visibility === k} onChange={() => set({ ...f, visibility: k })} />
              <span className="block text-sm font-medium">{name}</span><span className="text-xs text-dim">{hint}</span>
            </label>))}
          </div>
        </fieldset>
        <Button tone="primary" onClick={async () => { if (await act("update_profile", "", f)) { setToast({ text: "Profile saved", kind: "ok" }); refreshInbox(); } }}>Save profile</Button>
      </div>
    </Card>
  );
}
