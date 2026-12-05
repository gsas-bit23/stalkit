"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp } from "@/components/app-state";
import { parseKey } from "@/components/positions";
import { ago, Button, Card, Empty, Field, Gate, short, Wallet } from "@/components/ui";

type Message = { id: number; sender: string; body: string; created_at: string };

export default function Messages() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-ink sm:text-3xl">Messages</h1>
        <p className="mt-1 text-sm text-dim">Direct wallet-to-wallet messages stored by this app.</p>
      </div>
      <Gate social why="Sign in to read and send messages.">
        <Suspense><Inbox /></Suspense>
      </Gate>
    </div>
  );
}

function Inbox() {
  const { inbox, me } = useApp();
  const router = useRouter(), peer = parseKey(useSearchParams().get("with") ?? "")?.toBase58();
  const [to, setTo] = useState("");
  const open = (w: string) => router.push(`/messages?with=${w}`);
  const valid = parseKey(to)?.toBase58();
  return (
    <div className="grid items-start gap-5 md:grid-cols-[320px_1fr]">
      <Card>
        <Field label="Message a wallet" placeholder="Solana address" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button className="mt-2.5 w-full" disabled={!valid || valid === me} onClick={() => { open(valid!); setTo(""); }}>Start chat</Button>
        <ul className="mt-4 space-y-1">
          {inbox?.threads.map((t) => (
            <li key={t.peer} className="animate-fade-up">
              <button
                onClick={() => open(t.peer)}
                className={`w-full rounded-2xl border px-3.5 py-3 text-left text-sm transition-colors ${
                  t.peer === peer
                    ? "border-accent/35 bg-raised text-accent-deep"
                    : "border-transparent hover:bg-bg"
                }`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <b className="font-mono font-semibold text-ink">{short(t.peer)}</b>
                  <span className="text-xs text-dim">{ago(t.created_at)}</span>
                </span>
                <span className="mt-0.5 block truncate text-dim">{t.body}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {peer ? <ThreadView key={peer} peer={peer} /> : <Card><Empty>Pick a conversation or start a new one.</Empty></Card>}
    </div>
  );
}

function ThreadView({ peer }: { peer: string }) {
  const { get, act, me, refreshInbox } = useApp();
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => { const r = await get<{ messages: Message[] }>(`/api/thread?with=${peer}`); if (r) setMessages(r.messages); }, [get, peer]);
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length]);
  const submit = async () => { if (await act("send_message", peer, { body })) { setBody(""); await load(); refreshInbox(); } };
  return (
    <Card title={short(peer)} aside={<span className="text-sm text-dim">Profile <Wallet a={peer} /></span>}>
      <div className="flex h-96 flex-col gap-2.5 overflow-y-auto rounded-2xl border border-line/70 bg-bg/60 p-4">
        {!messages.length && <Empty>No messages yet.</Empty>}
        {messages.map((m) => (
          <p
            key={m.id}
            title={ago(m.created_at)}
            className={`animate-fade-up max-w-[78%] rounded-2xl px-4 py-2.5 text-sm break-words whitespace-pre-wrap ${
              m.sender === me
                ? "studio-btn-primary self-end rounded-br-md text-white"
                : "self-start rounded-bl-md border border-line bg-panel text-ink"
            }`}
          >
            {m.body}
          </p>
        ))}
        <div ref={end} />
      </div>
      <form className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-end" onSubmit={(e) => e.preventDefault()}>
        <div className="flex-1">
          <Field label="Message" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <Button tone="primary" className="px-6" type="submit" disabled={!body.trim()} onClick={submit}>
          Sign and send
        </Button>
      </form>
      <p className="mt-2.5 text-xs text-dim">Messages are stored by this app and are not end-to-end encrypted.</p>
    </Card>
  );
}
