"use client";
import Link from "next/link";
import { useApp } from "@/components/app-state";
import { ModeBadge } from "@/components/honesty/ModeBadge";
import { Positions } from "@/components/positions";
import { ProfileForm } from "@/components/profile-form";
import { ViewersCard } from "@/components/privacy/viewers-card";
import { AvatarMonogram } from "@/components/social/AvatarMonogram";
import { CompactPositionsSummary } from "@/components/social/CompactPositionsSummary";
import styles from "@/components/social/social.module.css";
import { Card, Gate, PageHeader, short } from "@/components/ui";
import type { ExecutionMode } from "@/lib/private-er";

export default function Me() {
  const { inbox, trader, me, positions, prices, balance, erDelegated, erVenue, fastMode } = useApp();
  // The live session, as in the header: Fast Mode on with no rollup session still trades on Solana.
  const activeMode: ExecutionMode =
    !(erDelegated && fastMode) ? "standard" : erVenue === "private" ? "private" : "fast";

  return (
    <div className={`${styles.surface} mx-auto max-w-4xl space-y-6`}>
      <PageHeader
        badge="Account"
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            {me && <AvatarMonogram wallet={me} name={inbox?.me?.display_name} size="md" />}
            <span>{inbox?.me?.display_name || (me ? short(me) : "Profile")}</span>
          </span>
        }
        subtitle="Name, visibility and private viewers."
        aside={
          me ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <ModeBadge mode={activeMode} />
              <Link
                className="studio-btn studio-btn-plain inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold text-accent-deep"
                href={`/profile/${me}`}
              >
                Portfolio and history
              </Link>
            </div>
          ) : undefined
        }
      />
      <Gate social why="Sign in to edit your profile.">
        <div className="space-y-6">
          <CompactPositionsSummary
            positions={positions}
            prices={prices}
            collateral={balance}
            mode={activeMode}
          />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            {inbox?.me && <ProfileForm key={me} initial={inbox.me} />}
            <div className="space-y-6">
              <ViewersCard />
              <Card
                title="Backup wallet"
                aside={
                  <Link
                    className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent-deep hover:underline"
                    href="/security"
                  >
                    {trader?.backup ? "Manage" : "Set one up"}
                  </Link>
                }
              >
                <p className={`rounded-2xl border border-line/70 bg-bg/70 px-4 py-3 font-mono text-sm text-dim ${trader?.backup ? "break-all" : ""}`}>
                  {trader?.backup ?? "None yet. Without one, a stolen key cannot be stopped."}
                </p>
              </Card>
            </div>
          </div>
          <Positions />
        </div>
      </Gate>
    </div>
  );
}
