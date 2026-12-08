"use client";
import { useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { isDelegated } from "@/lib/er";
import { borrowFee, liquidationPrice, marketOf, pnl, usd, type Position } from "@/lib/perp";
import { useApp, type PendingPosition } from "./app-state";
import { Button, Card, Countdown, Empty, Field, Modal, money, price$, amount, short, useNow, Wallet } from "./ui";

export const Pnl = ({ v }: { v: number }) => (
  <span className={`font-mono text-sm font-semibold ${v >= 0 ? "text-up" : "text-down"}`}>
    {v >= 0 ? "+" : "−"}{money(Math.abs(v))}
  </span>
);
export const label = (p: Position) => `${p.long ? "Long" : "Short"} ${amount(p.size)} ${marketOf(p).symbol}`;

type DisplayPosition = Position & { status?: PendingPosition["status"]; error?: string };

const SidePill = ({ p }: { p: Position }) => (
  <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-sm font-medium whitespace-nowrap ${p.long ? "bg-up-bg text-up" : "bg-down-bg text-down"}`}>
    {label(p)}
  </span>
);
const dimmed = (p: DisplayPosition) => (p.status === "pending" ? "opacity-75" : p.status === "failed" ? "opacity-60" : "");

/** Positions as a table; on phones (below `sm`) as cards, so every field and the Close button fit without sideways scrolling. */
export function PositionTable({ positions, actions }: { positions: DisplayPosition[]; actions?: (p: DisplayPosition) => React.ReactNode }) {
  const { prices } = useApp();
  const now = useNow();
  const rows = positions.map((p) => {
    const price = prices[p.market]?.price, borrow = borrowFee(p, now);
    return {
      p,
      pair: `${marketOf(p).symbol}-PERP`,
      entry: price$(p.entry),
      liq: price$(liquidationPrice(p, now)),
      margin: money(p.margin),
      profit: price ? <Pnl v={pnl(p, price) - borrow} /> : <span className="font-mono text-dim">—</span>,
      profitTitle: borrow > 0 ? `After a ${money(borrow)} mUSDC borrow fee so far` : undefined,
    };
  });
  return (
    <>
      <ul data-testid="position-cards" className="space-y-3 sm:hidden">
        {rows.map((r) => (
          <li key={r.p.address} className={`animate-fade-up rounded-2xl border border-line/80 bg-bg/40 p-4 ${dimmed(r.p)}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">{r.pair}</span>
              <SidePill p={r.p} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
              {([["Entry", r.entry], ["Liquidation", r.liq], ["Margin", r.margin]] as const).map(([k, v]) => (
                <div key={k}><dt className="text-xs text-dim">{k}</dt><dd className="font-mono text-ink">{v}</dd></div>
              ))}
              <div title={r.profitTitle}><dt className="text-xs text-dim">Profit</dt><dd>{r.profit}</dd></div>
            </dl>
            {actions && <div className="mt-3.5 border-t border-line/70 pt-3.5">{actions(r.p)}</div>}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full text-left text-sm [&_td]:py-3.5 [&_td]:pr-4 [&_th]:pb-2.5 [&_th]:pr-4 [&_th]:text-xs [&_th]:font-semibold [&_th]:tracking-wide [&_th]:uppercase">
          <thead className="text-dim">
            <tr>
              <th>Pair</th>
              <th>Position</th>
              <th>Entry</th>
              <th>Liquidation</th>
              <th>Margin</th>
              <th>Profit</th>
              {actions && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.p.address} className={`animate-fade-up border-t border-line/80 transition-colors hover:bg-bg/50 ${dimmed(r.p)}`}>
                <td className="whitespace-nowrap font-semibold text-ink">{r.pair}</td>
                <td className="whitespace-nowrap"><SidePill p={r.p} /></td>
                <td className="whitespace-nowrap font-mono text-sm text-ink">{r.entry}</td>
                <td className="whitespace-nowrap font-mono text-sm text-ink">{r.liq}</td>
                <td className="whitespace-nowrap font-mono text-sm text-ink">{r.margin}</td>
                <td className="whitespace-nowrap" title={r.profitTitle}>{r.profit}</td>
                {actions && <td className="!pr-0">{actions(r.p)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Positions() {
  const { me, publicKey, market, positions, pendingPositions, closingIds, erSlotAddresses, erVenue, agentSession, agentKey, agentReady, ix, send, sendAsAgent, sendEr, sendErAsAgent } = useApp();
  const now = useNow();
  const [all, setAll] = useState(false);
  const erSet = new Set(erSlotAddresses);
  const onChain = new Set(positions.map((p) => p.address));
  const merged: DisplayPosition[] = [...pendingPositions.filter((p) => !onChain.has(p.address)), ...positions];
  const here = merged.filter((p) => p.market === market.address), shown = all ? merged : here;
  const [sending, setSending] = useState<Position | null>(null);
  const [editing, setEditing] = useState<Position | null>(null);
  const [closing, setClosing] = useState<Position | null>(null);
  const sessionLive = !!(agentSession && agentKey && agentReady && agentSession.expiresAt > now);
  const closePos = (p: Position) => {
    if (erSet.has(p.address)) {
      return sessionLive
        ? sendErAsAgent("Close position", [ix.erClose(agentKey!.publicKey, publicKey!, p, true)], [p.market], { closing: p.address })
        : sendEr("Close position", [ix.erClose(publicKey!, publicKey!, p, false)], [p.market], { closing: p.address });
    }
    return sessionLive
      ? sendAsAgent("Close position", [ix.agentClose(agentKey!.publicKey, publicKey!, p)], [p.market], { closing: p.address })
      : send("Close position", [ix.close(publicKey!, p)], [p.market], { closing: p.address });
  };
  const cancelXfer = (p: Position) => erSet.has(p.address)
    ? sendEr("Cancel transfer", [ix.cancelTransfer(publicKey!, p, publicKey!)])
    : send("Cancel transfer", [ix.cancelTransfer(publicKey!, p, publicKey!)]);
  return (
    <Card
      title="Your positions"
      aside={merged.length > 0 && (
        <div className="inline-flex gap-1 rounded-full border border-line bg-bg p-1 text-sm">
          {[false, true].map((a) => (
            <button
              key={String(a)}
              aria-pressed={all === a}
              onClick={() => setAll(a)}
              className={`min-h-[36px] rounded-full px-3 text-xs font-semibold transition-all ${
                all === a ? "studio-pill-active text-ink" : "text-dim hover:text-ink"
              }`}
            >
              {a ? `All pairs (${merged.length})` : `${market.symbol} (${here.length})`}
            </button>
          ))}
        </div>
      )}
    >
      {!shown.length ? (
        <Empty hint={me ? "Open a long or short on the right to see your live position here." : "Your devnet positions, margin, and PnL will appear here."}>
          {me ? (merged.length ? `No open ${market.symbol} positions.` : "No open positions.") : "Connect a wallet to see your positions."}
        </Empty>
      ) : (
        <PositionTable
          positions={shown}
          actions={(p) => (
            p.status === "pending" ? <div className="flex justify-end"><span className="rounded-full bg-raised px-2.5 py-1 text-xs font-semibold text-accent-deep">Pending…</span></div>
              : p.status === "confirmed" ? <div className="flex justify-end"><span className="rounded-full bg-up-bg px-2.5 py-1 text-xs font-semibold text-up">Confirmed</span></div>
              : p.status === "failed" ? <div className="flex justify-end"><span title={p.error} className="rounded-full bg-down-bg px-2.5 py-1 text-xs font-semibold text-down">Failed</span></div>
              : closingIds.has(p.address) ? <div className="flex justify-end"><span className="rounded-full bg-raised px-2.5 py-1 text-xs font-medium text-dim">Closing…</span></div>
              : (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {p.pendingOwner
                    ? <><span className="text-xs text-dim">To {short(p.pendingOwner)}: <Countdown until={p.transferReadyAt} /></span><Button onClick={() => cancelXfer(p)}>Cancel</Button></>
                    : erVenue === "private" && erSlotAddresses.includes(p.address)
                      ? null // a private slot can't be sent: exit the private session first
                      : <Button onClick={() => setSending(p)}>Send</Button>}
                  <Button onClick={() => setEditing(p)}>Margin</Button>
                  <Button onClick={() => setClosing(p)}>Close</Button>
                </div>
              )
          )}
        />
      )}
      {sending && <SendModal p={sending} onClose={() => setSending(null)} />}
      {editing && <MarginModal p={editing} onClose={() => setEditing(null)} />}
      {closing && <CloseModal p={closing} closeAll={() => closePos(closing)} onClose={() => setClosing(null)} />}
    </Card>
  );
}

const parseKey = (s: string) => { try { return new PublicKey(s.trim()); } catch { return null; } };
export { parseKey };

function SendModal({ p, onClose }: { p: Position; onClose: () => void }) {
  const { publicKey, trader, transferDelay, erSlotAddresses, ix, send, sendEr } = useApp();
  const [to, setTo] = useState("");
  const key = parseKey(to), instant = !!key && key.toBase58() === trader?.backup;
  const inEr = erSlotAddresses.includes(p.address);
  return (
    <Modal title={`Send ${label(p)}`} onClose={onClose}>
      <p className="mb-4 text-sm text-dim">The position stays open. It moves with its {money(p.margin)} mUSDC margin, entry price and profit.</p>
      <Field label="Recipient wallet" autoFocus value={to} onChange={(e) => setTo(e.target.value)} placeholder="Solana address" />
      {trader?.backup && (
        <button className="mt-2 min-h-[36px] text-sm font-semibold text-accent-deep hover:underline" onClick={() => setTo(trader.backup!)}>
          Use my backup wallet
        </button>
      )}
      <p className="my-4 rounded-2xl border border-line bg-bg/80 p-3.5 text-sm text-ink">
        {instant ? "This is your backup wallet, so the position moves instantly." : `There is a ${Math.round(transferDelay / 60) || 1} minute timelock, then the recipient has to accept. You or your backup wallet can cancel until then.`}
      </p>
      <div className="flex justify-end gap-2">
        <Button tone="ghost" onClick={onClose}>Back</Button>
        <Button tone="primary" disabled={!key || key.equals(publicKey!)} onClick={async () => {
          const fn = inEr ? sendEr : send;
          if (await fn("Send position", [ix.proposeTransfer(publicKey!, p, key!, inEr ? "er" : "l1")], instant ? [] : [p.market])) onClose();
        }}>Send position</Button>
      </div>
    </Modal>
  );
}

const CLOSE_SHARES = [25, 50, 75, 100];

/** Close all of a position, or part of it (`reduce_position`: same price checks, a proportional share of margin,
 *  borrow fee and profit). Partial closes need at least 1 mUSDC of margin left and no transfer waiting. */
function CloseModal({ p, closeAll, onClose }: { p: Position; closeAll: () => Promise<unknown>; onClose: () => void }) {
  const { publicKey, prices, erSlotAddresses, agentSession, agentKey, agentReady, ix, send, sendAsAgent, sendEr, sendErAsAgent } = useApp();
  const now = useNow();
  const [share, setShare] = useState(100);
  const inEr = erSlotAddresses.includes(p.address);
  const sessionLive = !!(agentSession && agentKey && agentReady && agentSession.expiresAt > now);
  const price = prices[p.market]?.price;
  const f = share / 100, size = p.size * f;
  const partOk = (s: number) => s === 100 || (!p.pendingOwner && p.margin * (1 - s / 100) >= 1);
  const fee = price ? (size * price * marketOf(p).feeBps) / 10_000 : 0;
  const back = price ? Math.max(0, p.margin * f + (pnl(p, price) - borrowFee(p, now)) * f - fee) : null;
  const submit = async () => {
    if (share === 100) { onClose(); await closeAll(); return; }
    const units = new BN(Math.floor(p.size * 1e9 * f));
    const ok = inEr
      ? sessionLive
        ? await sendErAsAgent("Close part", [ix.erReduce(agentKey!.publicKey, publicKey!, p, units, true)], [p.market])
        : await sendEr("Close part", [ix.erReduce(publicKey!, publicKey!, p, units)], [p.market])
      : sessionLive
        ? await sendAsAgent("Close part", [ix.agentReduce(agentKey!.publicKey, publicKey!, p, units)], [p.market])
        : await send("Close part", [ix.reduce(publicKey!, p, units)], [p.market]);
    if (ok) onClose();
  };
  return (
    <Modal title={`Close ${label(p)}`} onClose={onClose}>
      <div className="grid grid-cols-4 gap-1 rounded-full border border-line bg-bg p-1 text-sm" role="radiogroup" aria-label="How much to close">
        {CLOSE_SHARES.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={share === s}
            disabled={!partOk(s)}
            onClick={() => setShare(s)}
            className={`min-h-[36px] rounded-full text-xs font-semibold transition-all disabled:opacity-40 ${share === s ? "studio-pill-active text-ink" : "text-dim hover:text-ink"}`}
          >
            {s}%
          </button>
        ))}
      </div>
      <div className="my-4 rounded-2xl border border-line bg-bg/80 px-3.5 py-2.5 text-sm">
        <div className="flex justify-between py-1"><span className="text-dim">Closing</span><span className="font-mono text-ink">{amount(size)} {marketOf(p).symbol}</span></div>
        <div className="flex justify-between py-1"><span className="text-dim">You get back about</span><span className="font-mono text-ink">{back === null ? "—" : `${money(back)} mUSDC`}</span></div>
        {share < 100 && <div className="flex justify-between py-1"><span className="text-dim">Stays open</span><span className="font-mono text-ink">{amount(p.size - size)} {marketOf(p).symbol}, {money(p.margin * (1 - f))} margin</span></div>}
      </div>
      {p.pendingOwner && <p className="mb-3 text-xs text-dim">A transfer is waiting, so only a full close is possible.</p>}
      <div className="flex justify-end gap-2">
        <Button tone="ghost" onClick={onClose}>Back</Button>
        <Button tone="primary" disabled={!partOk(share)} onClick={submit}>{share === 100 ? "Close position" : `Close ${share}%`}</Button>
      </div>
    </Modal>
  );
}

function MarginModal({ p, onClose }: { p: Position; onClose: () => void }) {
  const { publicKey, trader, erSlotAddresses, agentSession, agentKey, agentReady, ix, send, sendAsAgent, sendEr, sendErAsAgent } = useApp();
  const now = useNow();
  const [value, setValue] = useState("");
  const n = Number(value) || 0;
  const inEr = erSlotAddresses.includes(p.address);
  const sessionLive = !!(agentSession && agentKey && agentReady && agentSession.expiresAt > now);
  const canAddWithSession = sessionLive && (agentSession!.maxMargin === 0 || n <= agentSession!.maxMargin);
  const add = async () => {
    const ok = canAddWithSession
      ? await (inEr ? sendErAsAgent : sendAsAgent)("Add margin", [ix.agentAddMargin(agentKey!.publicKey, publicKey!, p, usd(n))])
      : await (inEr ? sendEr : send)("Add margin", [ix.addMargin(publicKey!, p, usd(n))]);
    if (ok) onClose();
  };
  const remove = async () => {
    const ok = sessionLive
      ? await (inEr ? sendErAsAgent : sendAsAgent)("Remove margin", [ix.agentRemoveMargin(agentKey!.publicKey, publicKey!, p, usd(n))], [p.market])
      : await (inEr ? sendEr : send)("Remove margin", [ix.removeMargin(publicKey!, p, usd(n))], [p.market]);
    if (ok) onClose();
  };
  return (
    <Modal title={`Margin for ${label(p)}`} onClose={onClose}>
      <p className="mb-4 text-sm text-dim">
        Margin <span className="font-mono font-medium text-ink">{money(p.margin)} mUSDC</span>. Free collateral <span className="font-mono font-medium text-ink">{money(trader?.collateral ?? 0)} mUSDC</span>.
      </p>
      <Field label="Amount" unit="mUSDC" autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="mt-4 flex justify-end gap-2">
        <Button disabled={!n || !!p.pendingOwner} onClick={remove}>Remove</Button>
        <Button tone="primary" disabled={!n || n > (trader?.collateral ?? 0)} onClick={add}>Add</Button>
      </div>
    </Modal>
  );
}

export function Incoming() {
  const { connection } = useConnection();
  const { publicKey, incoming, trader, ix, send, sendEr } = useApp();
  const now = useNow();
  const accept = async (p: Position) => {
    const del = await isDelegated(connection, new PublicKey(p.address));
    if (del) {
      if (!trader) {
        const ok = await send("Init trader account", [ix.initTrader(publicKey!, publicKey!)]);
        if (!ok) return;
      }
      return sendEr("Accept position", [ix.acceptTransfer(publicKey!, p, "er"), ix.undelegatePosition(publicKey!, p)], [p.market]);
    }
    return send("Accept position", [...(trader ? [] : [ix.initTrader(publicKey!, publicKey!)]), ix.acceptTransfer(publicKey!, p)], [p.market]);
  };
  const decline = async (p: Position) => {
    const del = await isDelegated(connection, new PublicKey(p.address));
    return (del ? sendEr : send)("Decline position", [ix.cancelTransfer(publicKey!, p, new PublicKey(p.owner))]);
  };
  return (
    <Card title="Positions sent to you" className="!border-accent/50">
      <PositionTable
        positions={incoming}
        actions={(p) => {
          const locked = p.transferReadyAt > now;
          return (
            <div className="flex items-center justify-end gap-2">
              <span className="text-xs text-dim">From <Wallet a={p.owner} /></span>
              <Button tone="primary" disabled={locked} onClick={() => accept(p)}>
                {locked ? <>Accept in <Countdown until={p.transferReadyAt} /></> : "Accept"}
              </Button>
              <Button onClick={() => decline(p)}>Decline</Button>
            </div>
          );
        }}
      />
    </Card>
  );
}
