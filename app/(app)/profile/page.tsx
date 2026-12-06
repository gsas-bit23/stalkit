"use client";
import Link from "next/link";
import { useApp } from "@/components/app-state";
import { Positions } from "@/components/positions";
import { ProfileForm } from "@/components/profile-form";
import { ViewersCard } from "@/components/privacy/viewers-card";
import { Card, Gate, PageHeader, short } from "@/components/ui";

export default function Me() {
  const { inbox, trader, me } = useApp();
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        badge="Account"
        title={inbox?.me?.display_name || (me ? short(me) : "Profile")}
        subtitle="Edit your display name, choose who can see your profile, and manage private viewers."
        aside={
          me ? (
            <Link
              className="studio-btn studio-btn-plain inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold text-accent-deep"
              href={`/profile/${me}`}
            >
              Portfolio and history
            </Link>
          ) : undefined
        }
      />
      <Gate social why="Sign in to edit your profile and choose who can see it.">
        <div className="space-y-6">
          {inbox?.me && <ProfileForm key={me} initial={inbox.me} />}
          <ViewersCard />
          <Card
            title="Backup wallet"
            aside={
              <Link className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent-deep hover:underline" href="/security">
                {trader?.backup ? "Manage" : "Set one up"}
              </Link>
            }
          >
            <p className="rounded-2xl border border-line/70 bg-bg/70 px-4 py-3 font-mono text-sm break-all text-dim">
              {trader?.backup ?? "No backup wallet yet. If this key is stolen, nothing can stop the thief."}
            </p>
          </Card>
          <Positions />
        </div>
      </Gate>
    </div>
  );
}
