"use client";
import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import { ADMIN_DELAY, describeAdminChange, fetchAdminChanges, getProgram, type AdminChange } from "@/lib/perp";
import { useApp, type Protected } from "@/components/app-state";
import { label, parseKey, PositionTable } from "@/components/positions";
import { DocLink } from "@/components/hint";
import { SessionKeyCard } from "@/components/session-key";
import { underThreat } from "@/components/shell";
import { Button, Card, Countdown, Field, Gate, money, PageHeader, short, useNow, Wallet } from "@/components/ui";

export default function Security() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        badge="Safety net"
        title="Security"
        subtitle="A backup wallet can stop a thief and rescue everything."
        aside={
          <div className="hidden h-24 w-48 overflow-hidden rounded-2xl bg-raised/50 sm:block">
            <img
              src="/art/studio-desk-800.webp"
              alt=""
              className="h-full w-full scale-110 object-cover object-right mix-blend-multiply"
            />
          </div>
        }
      />
      <div id="security-settings" className="space-y-5 scroll-mt-24">
        <Gate why="Connect the wallet to protect, or its backup.">
          <Content />
        </Gate>
      </div>
      <HowItWorks />
      <AdminChanges />
    </div>
  );
}

/** Admin changes that weaken a protection wait ADMIN_DELAY in a public proposal: everyone sees them here first. */
function AdminChanges() {
  const { connection } = useConnection();
  const program = useMemo(() => getProgram(connection), [connection]);
  const [list, setList] = useState<{ change: AdminChange; readyAt: number }[] | null>(null);
  const now = useNow();
  useEffect(() => {
    let live = true;
    const load = () => fetchAdminChanges(program).then((l) => { if (live) setList(l); }, () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { live = false; clearInterval(t); };
  }, [program]);
  return (
    <Card title="Pending admin changes" aside={<DocLink to="admin">How admin changes work</DocLink>}>
      <p className="text-sm text-dim">
        Changes that could weaken a protection wait {ADMIN_DELAY / 3600} hours in public before they apply, so you can leave first.
      </p>
      {list === null ? <p className="mt-3 text-sm text-dim">Loading…</p>
        : list.length === 0 ? <p className="mt-3 text-sm" data-testid="admin-changes-none">None pending.</p>
        : (
          <ul className="mt-3 space-y-2 text-sm" data-testid="admin-changes">
            {list.map((p) => (
              <li key={p.readyAt + describeAdminChange(p.change)} className="rounded-xl border border-line p-3">
                <p className="break-all">{describeAdminChange(p.change)}</p>
                <p className="mt-1 text-xs text-dim">{p.readyAt > now ? <>Can apply in <Countdown until={p.readyAt} /></> : "Can be applied now"}</p>
              </li>
            ))}
          </ul>
        )}
    </Card>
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
          ? `Changes take ${Math.round(backupDelay / 60) || 1} min. Your current backup stays in charge.`
          : "Use a wallet stored elsewhere, like a hardware wallet. It can take everything."}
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
  const steps = [
    `A thief's transfer or withdrawal waits ${mins} min.`,
    "Your backup sees a countdown.",
    "Cancel it, or rescue everything in one transaction.",
  ];
  return (
    <Card title="If your key is stolen" aside={<DocLink to="security">Read the full docs</DocLink>}>
      <ol className="grid gap-2 sm:grid-cols-3">
        {steps.map((t, i) => (
          <li key={t} className="flex items-start gap-2.5 rounded-2xl border border-line/70 bg-bg/70 p-3.5 text-sm text-ink">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep">{i + 1}</span>
            {t}
          </li>
        ))}
      </ol>
    </Card>
  );
}
