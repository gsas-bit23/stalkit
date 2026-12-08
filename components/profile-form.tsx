"use client";
import { useState } from "react";
import { useApp, type Profile } from "./app-state";
import { Button, Card, Field } from "./ui";
import { DocLink } from "./hint";

export const VISIBILITY = {
  public: ["Everyone", "Anyone who signs to view"],
  followers: ["My followers", "Wallets that follow you"],
  following: ["People I follow", "Only wallets you chose to follow"],
  private: ["Only me", "Nobody else can view it here"],
} as const;

export function ProfileForm({ initial }: { initial: Profile }) {
  const { act, refreshInbox, setToast } = useApp();
  const [f, set] = useState({ display_name: initial.display_name ?? "", bio: initial.bio ?? "", visibility: initial.visibility });
  return (
    <Card title="Your profile">
      <div className="space-y-4">
        <Field label="Name" maxLength={40} value={f.display_name} onChange={(e) => set({ ...f, display_name: e.target.value })} />
        <Field label="Bio" maxLength={280} value={f.bio} onChange={(e) => set({ ...f, bio: e.target.value })} />
        <fieldset>
          <legend className="mb-2.5 text-sm font-medium text-dim">
            Who can see your profile <DocLink to="visibility" className="ml-1" />
          </legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {Object.entries(VISIBILITY).map(([k, [name, hint]]) => {
              const checked = f.visibility === k;
              return (
                <label
                  key={k}
                  className={`studio-btn flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition-all ${
                    checked
                      ? "border-accent bg-raised shadow-[0_6px_14px_-6px_color-mix(in_srgb,var(--color-accent)_22%,transparent)]"
                      : "border-line bg-bg/60 hover:border-accent/40 hover:bg-raised/40"
                  }`}
                >
                  <input type="radio" name="visibility" className="sr-only" checked={checked} onChange={() => set({ ...f, visibility: k })} />
                  <span className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border ${checked ? "border-accent-deep bg-accent-deep" : "border-dim/40 bg-panel"}`}>
                    {checked && <span className="size-1.5 rounded-full bg-white" />}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-ink">{name}</span>
                    <span className="text-xs text-dim">{hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <Button tone="primary" className="px-6" onClick={async () => { if (await act("update_profile", "", f)) { setToast({ text: "Profile saved", kind: "ok" }); refreshInbox(); } }}>
          Save profile
        </Button>
      </div>
    </Card>
  );
}
