"use client";
import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useApp, type Protected } from "@/components/app-state";
import { label, parseKey, PositionTable } from "@/components/positions";
import { SecurityChapters } from "@/components/honesty/SecurityChapters";
import { SessionKeyCard } from "@/components/session-key";
import { underThreat } from "@/components/shell";
import { Button, Card, Countdown, Field, Gate, money, short, useNow, Wallet } from "@/components/ui";

export default function Security() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="studio-card flex flex-col items-start justify-between gap-4 overflow-hidden bg-gradient-to-r from-panel via-[#FAF8FF] to-raised/90 p-5 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
            <span className="size-1.5 rounded-full bg-accent" />
            Safety net
          </span>
          <h1 className="text-2xl font-bold text-ink sm:text-3xl">Security</h1>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-dim">
            If your wallet is ever stolen, your backup wallet can stop the thief and pull everything to safety.
          </p>
        </div>
        <div className="hidden h-24 w-48 shrink-0 overflow-hidden rounded-2xl bg-raised/50 sm:block">
          <img
            src="/art/studio-desk-800.webp"
            alt=""
            className="h-full w-full scale-110 object-cover object-right mix-blend-multiply"
          />
        </div>
      </div>
      <div id="security-settings" className="space-y-5 scroll-mt-24">
        <Gate why="Connect the wallet you want to protect, or the backup wallet that protects it.">
          <Content />
        </Gate>
      </div>
      <HowItWorks />
      <SecurityChapters />
    </div>
  );
}

function Content() {
  const { me, trader, positions, guarded, erDelegated, erSlotAddresses, erLedger, erVenue } = useApp();
  const self: Protected | null = trader && { ...trader, positions, erDelegated, erSlotAddresses, erVenue, pendingErRescue: erLedger?.pendingRescueCollateral ?? 0 };
  return (
    <>
      {[...guarded].sort((a, b) => Number(underThreat(b)) - Number(underThreat(a))).map((t) => <Guarded key={t.wallet} t={t} />)}
      {self?.backup && <Guarded t={self} mine />}
      <SessionKeyCard />
      <Backup key={me} />
    </>
  );
}

/** One protected wallet: what is leaving it, how long is left, and the two ways to stop it. */
function Guarded({ t, mine }: { t: Protected; mine?: boolean }) {
  const { publicKey, trader, transferDelay, backupDelay, ix, send, sendEr, rescueInErFlow } = useApp();
  const me = publicKey!, wallet = new PublicKey(t.wallet), backup = new PublicKey(t.backup!);
  const leaving = t.positions.filter((p) => p.pendingOwner), threat = underThreat(t);
  const rescue = () => {
    if (t.erDelegated) {
      return rescueInErFlow(wallet, backup, t.erSlotAddresses ?? [], t.erVenue ?? null);
    }
    return send(mine ? "Move everything to backup" : "Rescue everything", [
      // Create the backup's trader account on the fly if it never used the app.
      ...(!mine && !trader ? [ix.initTrader(me, backup)] : []),
      ix.rescue(me, wallet, backup, t.positions, true),
    ]);
  };
  const claimRescue = () => send("Claim rescued collateral", [
    ...(!mine && !trader ? [ix.initTrader(me, backup)] : []),
    ix.claimErRescue(wallet, backup),
  ]);
  return (
    <section className={`studio-card p-5 sm:p-6 ${threat && !mine ? "!border-warn !bg-[#FFFBF2]" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink">
            {mine ? "This wallet" : <>{short(t.wallet)}{threat ? ": funds are leaving" : " is safe"}</>}
            {t.erDelegated && <span className="rounded-full border border-up/25 bg-[#EBFBF4] px-2.5 py-0.5 text-xs font-semibold text-up">{t.erVenue === "private" ? "MagicBlock · Private" : "MagicBlock · Fast"}</span>}
          </h2>
          <p className="mt-1 text-sm text-dim">
            {mine ? <>Protected by <span className="font-mono text-ink">{short(t.backup!)}</span></> : "You are the backup for this wallet"}.{" "}
            {t.positions.length} open position{t.positions.length === 1 ? "" : "s"}, <span className="font-mono text-ink">{money(t.collateral)} mUSDC</span> free.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!!t.pendingErRescue && t.pendingErRescue > 0 && !t.erDelegated && (
            <Button tone="primary" onClick={claimRescue}>Claim {money(t.pendingErRescue)} mUSDC</Button>
          )}
          <Button
            tone={threat && !mine ? "primary" : "plain"}
            className={threat && !mine ? "!px-6 !py-3 !text-base" : ""}
            disabled={!t.positions.length && !t.collateral && !t.erDelegated}
            onClick={rescue}
          >
            {mine ? "Move everything to backup" : t.erDelegated ? "Emergency rescue from ER" : "Rescue everything to me"}
          </Button>
        </div>
      </div>
      <div className="mt-5 grid gap-3 empty:hidden sm:grid-cols-2">
        {leaving.map((p) => (
          <Leaving key={p.address} title={label(p)} until={p.transferReadyAt} total={transferDelay} to={p.pendingOwner!} cancel={() => (t.erDelegated ? sendEr : send)("Cancel transfer", [ix.cancelTransfer(me, p, wallet)])} />
        ))}
        {t.withdrawReadyAt > 0 && <Leaving title={`Withdrawal of ${money(t.withdrawAmount)} mUSDC`} until={t.withdrawReadyAt} total={transferDelay} cancel={() => send("Cancel withdrawal", [ix.cancelWithdraw(me, wallet)])} />}
        {t.backupReadyAt > 0 && (
          <Leaving
            title={t.pendingBackup ? "Backup wallet change" : "Backup wallet removal"}
            until={t.backupReadyAt}
            total={backupDelay}
            to={t.pendingBackup ?? undefined}
            cancel={() => send("Cancel backup change", [ix.cancelBackupChange(me, wallet)])}
            finish={mine ? () => send("Confirm backup change", [ix.finalizeBackup(me)]) : undefined}
          />
        )}
      </div>
      {!mine && t.positions.length > 0 && <div className="mt-5"><PositionTable positions={t.positions} /></div>}
    </section>
  );
}

function Leaving({ title, until, total, to, cancel, finish }: { title: string; until: number; total: number; to?: string; cancel: () => unknown; finish?: () => unknown }) {
  const locked = until > useNow();
  return (
    <div className="rounded-2xl border border-line bg-bg/85 p-4">
      <p className="mb-3 text-sm font-medium text-ink">{title}{to && <span className="font-normal text-dim"> to <Wallet a={to} /></span>}</p>
      <Countdown big until={until} total={total} />
      <div className="mt-4 flex gap-2">
        <Button className="flex-1" onClick={cancel}>Cancel it</Button>
        {finish && <Button disabled={locked} onClick={finish}>Confirm</Button>}
      </div>
    </div>
  );
}

function Backup() {
  const { publicKey, trader, backupDelay, ix, send } = useApp();
  const [value, setValue] = useState("");
  const me = publicKey!, key = parseKey(value), has = !!trader?.backup;
  return (
    <Card title={has ? "Change backup wallet" : "Choose a backup wallet"}>
      <p className="mb-4 text-sm leading-relaxed text-dim">
        {has
          ? `Your backup is ${trader!.backup}. Changes take ${Math.round(backupDelay / 60) || 1} minutes, so a thief cannot swap it before your backup reacts.`
          : "Use a wallet whose key is stored somewhere else, such as a hardware wallet. It will be able to take everything in this account, so it must be yours."}
      </p>
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="min-w-60 flex-1">
          <Field label="Backup wallet address" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Solana address" />
        </div>
        <Button tone="primary" className="px-6" disabled={!key || key.equals(me)} onClick={() => send("Set backup wallet", [...(trader ? [] : [ix.initTrader(me, me)]), ix.setBackup(me, key)])}>
          {has ? "Request change" : "Set backup"}
        </Button>
        {has && <Button tone="ghost" onClick={() => send("Request backup removal", [ix.setBackup(me, null)])}>Remove</Button>}
      </div>
    </Card>
  );
}

function HowItWorks() {
  const { transferDelay } = useApp();
  const mins = Math.round(transferDelay / 60) || 1;
  return (
    <Card title="What happens if your key is stolen">
      <ol className="grid gap-3 sm:grid-cols-3">
        <li className="rounded-2xl border border-line/70 bg-bg/70 p-4 text-sm text-dim">
          <span className="mb-2 inline-flex size-7 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep">1</span>
          <p><b className="font-semibold text-ink">The thief tries to move funds.</b> Sending a position or withdrawing starts a {mins} minute timelock.</p>
        </li>
        <li className="rounded-2xl border border-line/70 bg-bg/70 p-4 text-sm text-dim">
          <span className="mb-2 inline-flex size-7 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep">2</span>
          <p><b className="font-semibold text-ink">Your backup wallet sees it.</b> A warning appears in the app with a countdown.</p>
        </li>
        <li className="rounded-2xl border border-line/70 bg-bg/70 p-4 text-sm text-dim">
          <span className="mb-2 inline-flex size-7 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep">3</span>
          <p><b className="font-semibold text-ink">You cancel or rescue.</b> One transaction moves every position and all free collateral to the backup, instantly.</p>
        </li>
      </ol>
    </Card>
  );
}
