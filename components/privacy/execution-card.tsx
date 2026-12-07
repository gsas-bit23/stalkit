"use client";
/** Execution mode: MagicBlock · Private (TEE, default when Fast Mode is on), MagicBlock · Fast (public Asia ER),
 *  or Solana · Standard.
 *  - `ModeSelector` is the first-class segmented control at the top of the trade ticket.
 *  - `ExecutionCard` is the session panel under the ticket (start / commit / exit, slots, TEE attestation).
 *  Both derive the mode from the same app state via `useExecutionChoice`, and gate per market with the one
 *  rollup-price map from `ErFeedsProvider`. */
import Link from "next/link";
import { useApp } from "@/components/app-state";
import { useErPriceOk } from "@/components/trade/er-feeds";
import { Button, Card, Row } from "@/components/ui";
import { DocLink, Hint } from "@/components/hint";
import { EXECUTION_LABEL } from "@/lib/private-er";
import { PRIVATE_SLOT_COUNT } from "@/lib/privacy/program";
import { ER_SLOT_IDS } from "@/lib/er";
import { marketOf, rollupOnlyOpen } from "@/lib/perp";
import { MODE_HELPER, MODE_VISIBILITY, MODES, modeGate, syncTradeUrl, type ExecutionMode } from "@/lib/trade-modes";

type Choice = ExecutionMode;

/** The chosen mode (preference + live session), what the selected market can actually do, and the picker. */
export function useExecutionChoice() {
  const { fastMode, setFastMode, erDelegated, erVenue, priv, market } = useApp();
  const erOk = useErPriceOk(market);
  const active: Choice | null = erDelegated ? (erVenue === "private" ? "private" : "fast") : null;
  const choice: Choice = active && fastMode ? active : !fastMode ? "standard" : priv.fastVenue === "private" ? "private" : "fast";
  const gates = Object.fromEntries(MODES.map((c) => [c, modeGate(c, market, erOk)])) as Record<Choice, ReturnType<typeof modeGate>>;
  /** Without a live session, a market the rollups cannot price simply trades in Standard, and a rollup-only
   *  market (no Solana price) shows the rollup mode it will trade in once a session starts. */
  const rollupPick: Choice = priv.fastVenue === "private" ? "private" : "fast";
  const effective: Choice = active || gates[choice].ok ? choice : gates.standard.ok ? "standard" : gates[rollupPick].ok ? rollupPick : choice;
  const canPick = (c: Choice) => {
    if (active && c !== active && c !== "standard") return { ok: false as const, reason: `Exit your ${EXECUTION_LABEL[active]} session first` };
    return gates[c];
  };
  const pick = (c: Choice, o: { url?: boolean } = {}) => {
    if (!canPick(c).ok) return false;
    if (o.url !== false) syncTradeUrl({ mode: c });
    if (c === "standard") { setFastMode(false); return true; }
    setFastMode(true);
    if (!active) priv.setFastVenue(c === "private" ? "private" : "public");
    return true;
  };
  return { active, choice, effective, gates, canPick, pick, erOk };
}

export function ModeSelector() {
  const { lastLatencyMs } = useApp();
  const { active, effective, gates, canPick, pick } = useExecutionChoice();
  const gated = !gates.fast.ok ? gates.fast.reason : !gates.standard.ok ? gates.standard.reason : null;
  const exitHint = active && !gates.fast.ok && gates.standard.ok;
  const vis = MODE_VISIBILITY[effective];
  return (
    <div className="mb-4" data-testid="mode-selector">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-dim">Mode<Hint label="Mode" doc="modes">Private hides positions. Fast is quick and public. Standard is plain Solana.</Hint></span>
        <span className="flex items-center gap-1.5">
          <span className={`rounded-full px-2 py-0.5 font-semibold ${effective === "private" ? "bg-accent/15 text-accent-deep" : effective === "fast" ? "bg-up/15 text-up" : "bg-raised text-dim"}`} data-testid="mode-badge">
            {EXECUTION_LABEL[effective]}
          </span>
          {lastLatencyMs !== null && (
            <span className="font-mono text-dim" title="Measured confirm time of your last transaction">{lastLatencyMs} ms</span>
          )}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-1 rounded-2xl border border-line bg-bg p-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3" role="radiogroup" aria-label="Execution mode">
        {MODES.map((c) => {
          const can = canPick(c), on = effective === c;
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={!can.ok}
              data-mode={c}
              disabled={!can.ok && !on}
              title={can.ok ? EXECUTION_LABEL[c] : can.reason}
              onClick={() => pick(c)}
              className={`flex min-h-[48px] flex-row items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-all disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[52px] sm:flex-col sm:justify-center sm:gap-0 sm:px-1.5 sm:py-1.5 sm:text-center lg:min-h-[44px] lg:flex-row lg:items-center lg:justify-between lg:gap-2 lg:px-3 lg:py-2 lg:text-left xl:min-h-[52px] xl:flex-col xl:justify-center xl:gap-0 xl:px-1.5 xl:py-1.5 xl:text-center ${
                on
                  ? c === "private" ? "bg-panel text-ink shadow-[0_4px_12px_-6px_rgba(124,92,255,0.45)] ring-1 ring-accent/50"
                    : c === "fast" ? "bg-panel text-ink shadow-[0_4px_12px_-6px_rgba(16,185,129,0.4)] ring-1 ring-up/40"
                    : "bg-panel text-ink shadow-sm ring-1 ring-line"
                  : "text-dim hover:bg-panel/70 hover:text-ink"
              }`}
            >
              <span className="shrink-0 whitespace-nowrap text-xs font-semibold leading-tight xl:shrink xl:whitespace-normal">{EXECUTION_LABEL[c]}</span>
              <span className="text-right text-[11px] leading-tight text-dim sm:mt-0.5 sm:text-center sm:text-[10px] lg:mt-0 lg:text-right xl:mt-0.5 xl:text-center">{can.ok ? MODE_HELPER[c] : "Unavailable"}</span>
            </button>
          );
        })}
      </div>
      {gated && <p className="mt-2 text-xs text-dim" data-testid="mode-gate-reason">{gated}{exitHint ? " Exit your session to trade it." : ""}</p>}
      <details className="mt-2 text-xs">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-medium text-dim hover:text-ink lg:min-h-[32px]">What&apos;s visible in this mode</summary>
        <div className="mt-1 space-y-1.5 rounded-xl border border-line/70 bg-bg/70 p-2.5 text-dim">
          {vis.hidden.length > 0 && <p><b className="font-semibold text-ink">Hidden:</b> {vis.hidden.join(" · ")}</p>}
          <p><b className="font-semibold text-ink">Visible:</b> {vis.visible.join(" · ")}</p>
          <Link href="/docs#modes" className="inline-flex min-h-[44px] items-center font-medium text-accent-deep hover:underline lg:min-h-0">Compare all three modes →</Link>
        </div>
      </details>
    </div>
  );
}

export function ExecutionCard() {
  const { erFreeAddresses, lastLatencyMs, startErSession, commitErSession, priv, viewers, positions, erSlotAddresses, trader, agentSession } = useApp();
  const { active, effective } = useExecutionChoice();
  if (!active && effective === "standard") return null;
  const members = 2 + (trader?.backup ? 1 : 0) + (agentSession ? 1 : 0) + viewers.length; // you + keeper + backup + session key + viewers
  const total = active === "private" ? PRIVATE_SLOT_COUNT : ER_SLOT_IDS.length;
  const openPrivate = positions.filter((p) => erSlotAddresses.includes(p.address)).length;
  const stuck = [...new Set(rollupOnlyOpen(positions, erSlotAddresses).map((p) => marketOf(p).symbol))];
  const shown = active ?? effective;
  const badge = active ? EXECUTION_LABEL[active] : "No session";
  return (
    <Card title={`${EXECUTION_LABEL[shown]} session`} aside={<span className={`rounded px-2 py-0.5 text-xs font-medium ${active === "private" ? "bg-accent/15 text-accent" : active ? "bg-up/15 text-up" : "text-dim"}`}>{badge}</span>}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-dim">
          {shown === "private" && "Positions hidden from everyone but your list. Your wallet stays public."}
          {shown === "fast" && "Public rollup. ~600 ms end-to-end (~10 ms rollup block)."}{" "}
          <DocLink to={shown === "private" ? "mode-private" : "mode-fast"} />
        </p>
        {active === "private" && (
          <div className="rounded-lg border border-line p-3 text-xs">
            <Row k="Rollup attestation">{priv.integrity ? (priv.integrity.ok ? <span className="text-up">TDX verified</span> : <span className="text-down" title={priv.integrity.detail}>not verified</span>) : "—"}</Row>
            <Row k="Signed in to private rollup">{priv.token ? "yes" : <Button tone="ghost" className="!p-0 text-accent" disabled={priv.unlocking} onClick={() => priv.unlock()}>Sign in</Button>}</Row>
            <Row k="Who can see your positions">{members} wallets · <Link href="/profile" className="text-accent">manage</Link></Row>
          </div>
        )}
        {lastLatencyMs !== null && <Row k="Last confirm"><span className="font-mono text-xs">{lastLatencyMs} ms</span></Row>}
        {active ? (
          <>
            <Row k="Free slots">{erFreeAddresses.length} / {total}</Row>
            {active === "private" ? (
              <>
                <Button tone="plain" className="w-full" disabled={openPrivate > 0} onClick={() => commitErSession(true)}>{openPrivate > 0 ? "Close positions to exit" : "Exit & settle to Solana"}</Button>
                <p className="text-xs text-dim">Exiting makes your net balance public.</p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Button tone="ghost" onClick={() => commitErSession(false)}>Commit to Solana</Button>
                  <Button tone="plain" disabled={stuck.length > 0} onClick={() => commitErSession(true)}>Exit &amp; settle</Button>
                </div>
                {stuck.length > 0 && <p className="text-xs text-dim" data-testid="exit-blocked">Close your {stuck.join(" and ")} position{stuck.length > 1 ? "s" : ""} to exit: {stuck.join(" and ")} trades in Fast and Private only. <DocLink to="rollup-only" /></p>}
              </>
            )}
          </>
        ) : (
          <Button tone="primary" className="w-full" onClick={startErSession}>{effective === "private" ? "Start private session" : "Start Fast session"}</Button>
        )}
      </div>
    </Card>
  );
}
