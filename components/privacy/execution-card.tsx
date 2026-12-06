"use client";
/** Execution mode: MagicBlock · Private (TEE, default when Fast Mode is on), MagicBlock · Fast (public Asia ER),
 *  or Solana · Standard. Replaces the old Fast Mode card. */
import Link from "next/link";
import { useApp } from "@/components/app-state";
import { Button, Card, Row } from "@/components/ui";
import { EXECUTION_LABEL } from "@/lib/private-er";
import { PRIVATE_SLOT_COUNT } from "@/lib/privacy/program";
import { ER_SLOT_IDS } from "@/lib/er";

type Choice = "private" | "fast" | "standard";

export function ExecutionCard() {
  const { fastMode, setFastMode, erDelegated, erVenue, erFreeAddresses, lastLatencyMs, startErSession, commitErSession, priv, viewers, positions, erSlotAddresses, trader, agentSession } = useApp();
  const members = 2 + (trader?.backup ? 1 : 0) + (agentSession ? 1 : 0) + viewers.length; // you + keeper + backup + session key + viewers
  const active: Choice | null = erDelegated ? (erVenue === "private" ? "private" : "fast") : null;
  const choice: Choice = active && fastMode ? active : !fastMode ? "standard" : priv.fastVenue === "private" ? "private" : "fast";
  const pick = (c: Choice) => {
    if (c === "standard") return setFastMode(false);
    setFastMode(true);
    if (!active) priv.setFastVenue(c === "private" ? "private" : "public");
  };
  const total = active === "private" ? PRIVATE_SLOT_COUNT : ER_SLOT_IDS.length;
  const openPrivate = positions.filter((p) => erSlotAddresses.includes(p.address)).length;
  const badge = active ? EXECUTION_LABEL[active] : EXECUTION_LABEL.standard;
  return (
    <Card title="Execution" aside={<span className={`rounded px-2 py-0.5 text-xs font-medium ${active === "private" ? "bg-accent/15 text-accent" : active ? "bg-up/15 text-up" : "text-dim"}`}>{badge}</span>}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-bg p-1" role="tablist" aria-label="Execution mode">
          {(["private", "fast", "standard"] as const).map((c) => (
            <button key={c} type="button" role="tab" aria-selected={choice === c} disabled={!!active && c !== active && c !== "standard"}
              onClick={() => pick(c)} title={EXECUTION_LABEL[c]}
              className={`rounded-md py-1.5 text-xs font-medium disabled:opacity-40 ${choice === c ? "bg-raised text-ink" : "text-dim hover:text-ink"}`}>
              {c === "private" ? "Private" : c === "fast" ? "Fast" : "Standard"}
            </button>
          ))}
        </div>
        <p className="text-xs text-dim">
          {choice === "private" && "MagicBlock Private Ephemeral Rollup (Intel TDX). Size, side, entry, margin, liquidation price and PnL are hidden from everyone except you, your backup wallet, the liquidation keeper and viewers you choose."}
          {choice === "fast" && "MagicBlock public Ephemeral Rollup (Asia). About 10 ms per trade, but anyone can read your positions."}
          {choice === "standard" && "Plain Solana transactions. Everything is public."}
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
                <p className="text-xs text-dim">Private sessions never snapshot open positions to Solana. When you exit, your net balance and per-market totals become public.</p>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button tone="ghost" onClick={() => commitErSession(false)}>Commit to Solana</Button>
                <Button tone="plain" onClick={() => commitErSession(true)}>Exit &amp; settle</Button>
              </div>
            )}
          </>
        ) : choice !== "standard" ? (
          <Button tone="primary" className="w-full" onClick={startErSession}>{choice === "private" ? "Start private session" : "Start Fast session"}</Button>
        ) : null}
      </div>
    </Card>
  );
}
