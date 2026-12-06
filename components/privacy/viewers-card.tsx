"use client";
/** Who can see your private positions on chain, wired to the profile's visibility setting. */
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useApp } from "@/components/app-state";
import { Button, Card, Field, Row, short, Wallet } from "@/components/ui";
import { MAX_VIEWERS } from "@/lib/privacy/program";
import { loadManualViewers, saveManualViewers, VISIBILITY_ON_CHAIN, type Visibility } from "@/lib/privacy/viewers";

const KEEPER = process.env.NEXT_PUBLIC_PRIVACY_KEEPER || "DANSFPneubxqr8Pjv12mzXSYhszcTbqFW8pHAMydyGk3";

export function ViewersCard() {
  const { me, trader, agentSession, erVenue, viewers, syncViewers, inbox } = useApp();
  const [manual, setManual] = useState<string[]>([]);
  const [add, setAdd] = useState("");
  useEffect(() => { if (me) setManual(loadManualViewers(me)); }, [me]);
  if (!me) return null;
  const vis = (inbox?.me?.visibility ?? "public") as Visibility;
  const valid = (() => { try { return !!add && new PublicKey(add) && add !== me && !manual.includes(add); } catch { return false; } })();
  const save = (list: string[]) => { setManual(list); saveManualViewers(me, list); };
  const live = erVenue === "private";
  return (
    <Card title="Who can see your positions on chain" aside={<span className="text-xs text-dim">MagicBlock · Private</span>}>
      <div className="space-y-3 text-sm">
        <p className="text-xs text-dim">Your profile setting ({vis}): {VISIBILITY_ON_CHAIN[vis]} Changing the setting updates the list automatically while a private session is running.</p>
        <div className="rounded-lg border border-line p-3">
          <Row k="You">{short(me)}</Row>
          <Row k="Backup wallet (for rescue)">{trader?.backup ? <Wallet a={trader.backup} /> : "none"}</Row>
          <Row k="Liquidation keeper">{short(KEEPER)}</Row>
          {agentSession && <Row k="Session key (1-click)">{short(agentSession.delegate)}</Row>}
          {viewers.map((v) => <Row key={v} k="Viewer"><Wallet a={v} /></Row>)}
          {!viewers.length && <Row k="Viewers">none</Row>}
        </div>
        <div>
          <p className="mb-2 text-xs text-dim">Chosen viewers ({manual.length}/{MAX_VIEWERS}), used before followers:</p>
          <ul className="mb-2 space-y-1">{manual.map((w) => (
            <li key={w} className="flex items-center justify-between text-xs"><Wallet a={w} /><Button tone="ghost" className="!px-2 !py-0.5 text-xs" onClick={() => save(manual.filter((x) => x !== w))}>Remove</Button></li>
          ))}</ul>
          <div className="flex items-end gap-2">
            <div className="flex-1"><Field label="Add a wallet" value={add} onChange={(e) => setAdd(e.target.value.trim())} /></div>
            <Button disabled={!valid || manual.length >= MAX_VIEWERS} onClick={() => { save([...manual, add]); setAdd(""); }}>Add</Button>
          </div>
        </div>
        <Button tone="primary" className="w-full" disabled={!live} onClick={() => syncViewers()}>{live ? "Sync to chain" : "Start a private session to sync"}</Button>
      </div>
    </Card>
  );
}
