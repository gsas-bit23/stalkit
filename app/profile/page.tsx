"use client";
import Link from "next/link";
import { useApp } from "@/components/app-state";
import { Positions } from "@/components/positions";
import { ProfileForm } from "@/components/profile-form";
import { ViewersCard } from "@/components/privacy/viewers-card";
import { Card, Gate, short } from "@/components/ui";

export default function Me() {
  const { inbox, trader, me } = useApp();
  return (
    <Gate social why="Sign in to edit your profile and choose who can see it.">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="text-2xl font-semibold">{inbox?.me?.display_name || (me && short(me))}</h1>
          <Link className="text-sm text-accent" href={`/profile/${me}`}>Portfolio and history</Link>
        </div>
        {inbox?.me && <ProfileForm key={me} initial={inbox.me} />}
        <ViewersCard />
        <Card title="Backup wallet" aside={<Link className="text-sm text-accent" href="/security">{trader?.backup ? "Manage" : "Set one up"}</Link>}>
          <p className="text-sm break-all text-dim">{trader?.backup ?? "No backup wallet yet. If this key is stolen, nothing can stop the thief."}</p>
        </Card>
        <Positions />
      </div>
    </Gate>
  );
}
