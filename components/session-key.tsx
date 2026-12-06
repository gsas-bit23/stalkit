"use client";
import { useState } from "react";
import { useApp } from "./app-state";
import { Button, Card, Countdown, Field, money, Row, short, useNow } from "./ui";

const DURATIONS: [string, number][] = [
  ["15 min", 15 * 60],
  ["1 hour", 60 * 60],
  ["24 hours", 24 * 60 * 60],
];

export function SessionKeyCard() {
  const { agentSession, agentReady, agentSol, approveSession, revokeSession } = useApp();
  const [duration, setDuration] = useState(60 * 60);
  const [maxMargin, setMaxMargin] = useState("500");
  const now = useNow();

  const expired = !!agentSession && agentSession.expiresAt <= now;
  const activeHere = !!agentSession && agentReady && !expired;
  const activeElsewhere = !!agentSession && !agentReady && !expired;
  const cap = Number(maxMargin) || 0;

  return (
    <Card
      title="Session key"
      aside={
        activeHere ? <span className="rounded-full border border-up/25 bg-[#EBFBF4] px-2.5 py-0.5 text-xs font-semibold text-up">1-click active</span>
          : activeElsewhere ? <span className="rounded-full border border-warn/30 bg-[#FFF4E2] px-2.5 py-0.5 text-xs font-semibold text-[#8F5A0E]">Other browser</span>
          : expired ? <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">Expired</span>
          : <span className="rounded-full bg-raised px-2.5 py-0.5 text-xs font-medium text-dim">Off</span>
      }
    >
      {activeHere && agentSession ? (
        <div className="space-y-2 text-sm">
          <p className="text-xs leading-relaxed text-dim">Trades (open, close, margin) sign locally with no wallet popups. Withdrawals, transfers, and backup changes always require your main wallet.</p>
          <div className="rounded-2xl border border-line/70 bg-bg/70 px-3.5 py-2">
            <Row k="Delegate"><span className="font-mono text-xs">{short(agentSession.delegate)}</span></Row>
            <Row k="Expires in"><Countdown until={agentSession.expiresAt} /></Row>
            <Row k="Max margin / trade">{agentSession.maxMargin > 0 ? `${money(agentSession.maxMargin)} mUSDC` : "Unlimited"}</Row>
            <Row k="Session gas">{agentSol.toFixed(4)} SOL</Row>
          </div>
          <div className="pt-2">
            <Button tone="ghost" className="w-full" onClick={revokeSession}>Revoke session key</Button>
          </div>
        </div>
      ) : activeElsewhere && agentSession ? (
        <div className="space-y-3 text-sm">
          <p className="text-xs leading-relaxed text-dim">
            Delegate <span className="font-mono font-medium text-ink">{short(agentSession.delegate)}</span> is active on-chain (<Countdown until={agentSession.expiresAt} /> left), but its key is stored in another browser.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button tone="primary" onClick={() => approveSession(duration, cap)}>Replace here</Button>
            <Button tone="ghost" onClick={revokeSession}>Revoke</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-xs leading-relaxed text-dim">
            Approve once to open, close, and adjust margin without wallet popups. The session key stays in this browser and can never withdraw, transfer, accept, or change your backup wallet.
          </p>
          <div className="grid grid-cols-3 gap-1 rounded-full border border-line bg-bg p-1">
            {DURATIONS.map(([label, secs]) => (
              <button
                key={secs}
                type="button"
                onClick={() => setDuration(secs)}
                className={`min-h-[40px] rounded-full text-xs font-semibold transition-all ${
                  duration === secs ? "studio-pill-active text-ink" : "text-dim hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Field label="Max margin per trade (0 = no cap)" unit="mUSDC" inputMode="decimal" value={maxMargin} onChange={(e) => setMaxMargin(e.target.value)} />
          <div className="flex gap-2">
            <Button tone="primary" className="flex-1" onClick={() => approveSession(duration, cap)}>
              {expired ? "Re-approve session key" : "Enable 1-click trading"}
            </Button>
            {expired && <Button tone="ghost" onClick={revokeSession}>Clear</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}
