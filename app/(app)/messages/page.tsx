"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp } from "@/components/app-state";
import { AvatarMonogram } from "@/components/social/AvatarMonogram";
import { DigitBadge } from "@/components/social/DigitBadge";
import { unreadCountsByPeer } from "@/components/social/helpers";
import styles from "@/components/social/social.module.css";
import { parseKey } from "@/components/positions";
import { ago, Button, Card, Empty, Field, Gate, PageHeader, short, Wallet } from "@/components/ui";

type Message = { id: number; sender: string; body: string; created_at: string };

export default function Messages() {
  const { inbox } = useApp();
  const unreadTotal = useMemo(() => {
    const counts = unreadCountsByPeer(inbox?.notifications);
    return Object.values(counts).reduce((a, b) => a + b, 0);
  }, [inbox?.notifications]);

  return (
    <div className={`${styles.surface} space-y-6`}>
      <PageHeader
        badge="Inbox"
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            <span>Messages</span>
            <DigitBadge count={unreadTotal} label={`${unreadTotal} unread messages`} />
          </span>
        }
        subtitle="Direct wallet-to-wallet messages stored by this app."
      />
      <Gate social why="Sign in to read and send messages.">
        <Suspense><Inbox /></Suspense>
      </Gate>
    </div>
  );
}

function Inbox() {
  const { inbox, me } = useApp();
  const router = useRouter();
  const peer = parseKey(useSearchParams().get("with") ?? "")?.toBase58();
  const [to, setTo] = useState("");
  const open = (w: string) => router.push(`/messages?with=${w}`);
  const valid = parseKey(to)?.toBase58();
  const unreadByPeer = useMemo(() => unreadCountsByPeer(inbox?.notifications), [inbox?.notifications]);
  const threads = inbox?.threads ?? [];

  return (
    <div className="grid items-start gap-5 md:grid-cols-[336px_1fr]">
      <Card className={peer ? "hidden md:block" : ""}>
        <Field
          label="Message a wallet"
          placeholder="Solana address"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button
          tone="primary"
          className="mt-2.5 w-full"
          disabled={!valid || valid === me}
          onClick={() => {
            open(valid!);
            setTo("");
          }}
        >
          Start chat
        </Button>

        <div className="mt-5 border-t border-line pt-4">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-bold tracking-wider text-dim uppercase">
              Conversations
            </span>
            <span className="font-mono text-xs text-dim">{threads.length}</span>
          </div>

          {!threads.length ? (
            <p className="rounded-2xl border border-line/70 bg-bg/60 px-3.5 py-4 text-center text-xs text-dim">
              No conversations yet. Paste a Solana address above to start one.
            </p>
          ) : (
            <ul className="space-y-1">
              {threads.map((t) => {
                const active = t.peer === peer;
                const unread = unreadByPeer[t.peer] ?? 0;
                const preview = t.sender === me ? `You: ${t.body}` : t.body;
                return (
                  <li key={t.peer} className={styles.enterOnce}>
                    <button
                      type="button"
                      onClick={() => open(t.peer)}
                      aria-current={active ? "true" : undefined}
                      className={`${styles.threadRow} min-h-[56px] ${active ? styles.threadRowActive : ""}`}
                    >
                      <AvatarMonogram wallet={t.peer} size="md" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate font-mono text-sm font-semibold text-ink">
                            {short(t.peer)}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-dim">
                            {ago(t.created_at)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-xs text-dim">{preview}</span>
                          <DigitBadge
                            count={unread}
                            label={`${unread} unread from ${short(t.peer)}`}
                            className="shrink-0"
                          />
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>

      {peer ? (
        <ThreadView key={peer} peer={peer} onBack={() => router.push("/messages")} />
      ) : (
        <Card className="hidden md:block">
          <Empty hint="Select a conversation on the left or paste a wallet address to start a new thread.">
            Pick a conversation or start a new one.
          </Empty>
        </Card>
      )}
    </div>
  );
}

function ThreadView({ peer, onBack }: { peer: string; onBack: () => void }) {
  const { get, act, me, refreshInbox } = useApp();
  const [messages, setMessages] = useState<Message[]>([]);
  const [body, setBody] = useState("");
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await get<{ messages: Message[] }>(`/api/thread?with=${peer}`);
    if (r) setMessages(r.messages);
  }, [get, peer]);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length]);

  const submit = async () => {
    if (!body.trim()) return;
    if (await act("send_message", peer, { body })) {
      setBody("");
      await load();
      refreshInbox();
    }
  };

  return (
    <Card className="flex flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            tone="plain"
            className="md:hidden !px-3.5"
            onClick={onBack}
            aria-label="Back to conversations"
          >
            ← Chats
          </Button>
          <AvatarMonogram wallet={peer} size="sm" />
          <div className="min-w-0">
            <h2 className="truncate font-mono text-base font-bold text-ink">{short(peer)}</h2>
            <p className="text-xs text-dim">
              Profile <Wallet a={peer} />
            </p>
          </div>
        </div>
      </div>

      <div className={styles.threadScroll} role="log" aria-label={`Messages with ${short(peer)}`}>
        {!messages.length && (
          <Empty hint="Sign your first message below to start the conversation.">
            No messages yet.
          </Empty>
        )}
        {messages.map((m) => {
          const mine = m.sender === me;
          return (
            <div
              key={m.id}
              className={`${styles.enterOnce} flex flex-col ${mine ? "items-end" : "items-start"}`}
            >
              <p
                className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words whitespace-pre-wrap sm:max-w-[76%] ${
                  mine
                    ? "studio-btn-primary rounded-br-md text-white"
                    : "rounded-bl-md border border-line bg-panel text-ink"
                }`}
              >
                {m.body}
              </p>
              <span className="mt-1 px-1 font-mono text-[11px] text-dim">
                {ago(m.created_at)}
              </span>
            </div>
          );
        })}
        <div ref={end} />
      </div>

      <form
        className={styles.composerBar}
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <Field
              label="Message"
              placeholder="Write a message…"
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <Button
            tone="primary"
            className="min-h-[44px] w-full px-6 sm:w-auto"
            type="submit"
            disabled={!body.trim()}
            onClick={submit}
          >
            Sign and send
          </Button>
        </div>
        <p className="mt-2 text-xs text-dim">
          Messages are stored by this app and are not end-to-end encrypted.
        </p>
      </form>
    </Card>
  );
}
