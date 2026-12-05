"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp } from "@/components/app-state";
import { parseKey } from "@/components/positions";
import { ago, Button, Card, Empty, Field, Gate, short, Wallet } from "@/components/ui";

type Message = { id: number; sender: string; body: string; created_at: string };

export default function Messages() {
  return <div className="space-y-5"><h1 className="text-2xl font-semibold">Messages</h1><Gate social why="Sign in to read and send messages."><Suspense><Inbox /></Suspense></Gate></div>;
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
        <Button className="mt-2 w-full" disabled={!valid || valid === me} onClick={() => { open(valid!); setTo(""); }}>Start chat</Button>
        <ul className="mt-4">{inbox?.threads.map((t) => (
          <li key={t.peer}><button onClick={() => open(t.peer)} className={`w-full border-t border-line px-1 py-3 text-left text-sm ${t.peer === peer ? "text-accent" : ""}`}>
            <span className="flex justify-between"><b className="font-medium">{short(t.peer)}</b><span className="text-dim">{ago(t.created_at)}</span></span><span className="block truncate text-dim">{t.body}</span></button></li>))}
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
      <div className="flex h-96 flex-col gap-2 overflow-y-auto">
        {!messages.length && <Empty>No messages yet.</Empty>}
        {messages.map((m) => <p key={m.id} title={ago(m.created_at)} className={`max-w-[75%] rounded-xl px-3.5 py-2 text-sm break-words whitespace-pre-wrap ${m.sender === me ? "self-end bg-accent text-bg" : "self-start bg-raised"}`}>{m.body}</p>)}
        <div ref={end} />
      </div>
      <form className="mt-4 flex items-end gap-2" onSubmit={(e) => e.preventDefault()}>
        <div className="flex-1"><Field label="Message" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></div>
        <Button tone="primary" className="!py-3" type="submit" disabled={!body.trim()} onClick={submit}>Sign and send</Button>
      </form>
      <p className="mt-2 text-xs text-dim">Messages are stored by this app and are not end-to-end encrypted.</p>
    </Card>
  );
}
