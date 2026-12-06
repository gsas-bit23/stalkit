"use client";
/** Small building blocks for /docs. Content comes from lib/docs-content.ts. */
import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";
import { EXECUTION_LABEL } from "@/lib/private-er";
import { MODE_HELPER, MODES } from "@/lib/trade-modes";
import { isGlossaryId, type DocBlock, type GlossaryTerm } from "@/lib/docs-content";

const TOKEN = /\[\[([a-z0-9-]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

/** Renders the tiny inline markup described in lib/docs-content.ts. */
export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const k = i++;
    if (m[1]) {
      const label = m[2] ?? m[1].replace(/-/g, " ");
      out.push(isGlossaryId(m[1])
        ? <a key={k} href={`#g-${m[1]}`} className="font-medium text-ink underline decoration-accent/50 decoration-dotted underline-offset-4 hover:text-accent-deep">{label}</a>
        : <Fragment key={k}>{label}</Fragment>);
    } else if (m[3]) {
      const href = m[4], external = /^https?:/.test(href);
      const inner = /^`.*`$/.test(m[3]) ? <code className="break-all font-mono text-[0.85em]">{m[3].slice(1, -1)}</code> : m[3];
      out.push(external
        ? <a key={k} href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-accent-deep underline underline-offset-2 hover:text-ink">{inner}</a>
        : <Link key={k} href={href} className="font-medium text-accent-deep underline underline-offset-2 hover:text-ink">{inner}</Link>);
    } else if (m[5]) out.push(<b key={k} className="font-semibold text-ink">{m[5]}</b>);
    else if (m[6]) out.push(<code key={k} className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-[0.85em] text-ink">{m[6]}</code>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** Heading with a copy-link button. */
export function AnchorHeading({ id, level, children }: { id: string; level: 2 | 3; children: string }) {
  const [copied, setCopied] = useState(false);
  const Tag = level === 2 ? "h2" : "h3";
  const copy = async () => {
    const url = `${location.origin}/docs#${id}`;
    history.replaceState(history.state, "", `#${id}`);
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked: the URL hash is still updated */ }
  };
  return (
    <Tag id={id} data-doc-anchor className={`group flex scroll-mt-[calc(var(--app-nav-h,64px)+72px)] items-center gap-1 lg:scroll-mt-[calc(var(--app-nav-h,64px)+20px)] ${level === 2 ? "text-2xl font-bold tracking-tight text-ink" : "mt-7 text-lg font-bold text-ink"}`}>
      <span>{children}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy link to "${children}"`}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-base font-medium text-dim opacity-60 transition hover:bg-raised hover:text-accent-deep hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100 lg:size-8"
      >
        {copied ? <span className="text-xs font-semibold text-up">Copied</span> : <span aria-hidden="true">#</span>}
      </button>
    </Tag>
  );
}

export function Callout({ tone, title, text }: { tone: "note" | "warning"; title?: string; text: string }) {
  const warn = tone === "warning";
  return (
    <div role="note" className={`my-4 flex gap-3 rounded-2xl border p-4 text-sm leading-relaxed ${warn ? "border-warn/35 bg-[#FFFBF2]" : "border-accent/25 bg-raised/50"}`}>
      <span aria-hidden="true" className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${warn ? "bg-warn/15 text-[#8F5A0E]" : "bg-accent/15 text-accent-deep"}`}>{warn ? "!" : "i"}</span>
      <div className="min-w-0 text-dim">
        <span className="sr-only">{warn ? "Warning: " : "Note: "}</span>
        {title && <p className="font-semibold text-ink">{title}</p>}
        <p><Inline text={text} /></p>
      </div>
    </div>
  );
}

export function Steps({ items }: { items: { title: string; body: string }[] }) {
  return (
    <ol className="my-4 space-y-2.5">
      {items.map((s, i) => (
        <li key={s.title} className="flex gap-3 rounded-2xl border border-line/70 bg-bg/70 p-3.5 text-sm">
          <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-raised font-mono text-xs font-bold text-accent-deep">{i + 1}</span>
          <div className="min-w-0 leading-relaxed text-dim">
            <p className="font-semibold text-ink">{s.title}</p>
            <p><Inline text={s.body} /></p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Comparison table. Up to 3 columns it is a real table at every width; wider tables become stacked cards
 *  below 640px so nothing scrolls sideways. */
export function CompareTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  const narrow = head.length <= 3;
  return (
    <figure className="my-4">
      <div className={`overflow-hidden rounded-2xl border border-line ${narrow ? "" : "hidden sm:block"}`}>
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-raised/60">
            <tr>{head.map((h, i) => <th key={i} scope="col" className="px-3 py-2.5 text-xs font-semibold text-ink sm:px-3.5">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {rows.map((r, i) => (
              <tr key={i} className="align-top">
                {r.map((c, j) => j === 0
                  ? <th key={j} scope="row" className="px-3 py-2.5 font-medium text-ink sm:px-3.5"><Inline text={c} /></th>
                  : <td key={j} className="px-3 py-2.5 text-dim sm:px-3.5"><Inline text={c} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!narrow && <ul className="space-y-2 sm:hidden" aria-label={caption}>
        {rows.map((r, i) => (
          <li key={i} className="rounded-2xl border border-line/80 bg-bg/70 p-3.5 text-sm">
            <p className="font-semibold text-ink"><Inline text={r[0] || head[0]} /></p>
            <dl className="mt-1.5 space-y-1">
              {r.slice(1).map((c, j) => (
                <div key={j} className="flex flex-wrap justify-between gap-x-3">
                  {head[j + 1] && <dt className="text-xs text-dim">{head[j + 1]}</dt>}
                  <dd className="min-w-0 text-right text-ink"><Inline text={c} /></dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>}
    </figure>
  );
}

export function GlossaryList({ terms }: { terms: GlossaryTerm[] }) {
  return (
    <dl className="my-4 grid gap-2.5 sm:grid-cols-2">
      {terms.map((t) => (
        <div key={t.id} id={`g-${t.id}`} className="scroll-mt-[calc(var(--app-nav-h,64px)+72px)] rounded-2xl border border-line/70 bg-bg/70 p-3.5 text-sm target:border-accent target:bg-raised/60 lg:scroll-mt-[calc(var(--app-nav-h,64px)+20px)]">
          <dt className="font-semibold text-ink">{t.term}</dt>
          <dd className="mt-1 leading-relaxed text-dim"><Inline text={t.def} /></dd>
        </div>
      ))}
    </dl>
  );
}

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="my-4 space-y-2">
      {items.map((f) => (
        <details key={f.q} className="group rounded-2xl border border-line/80 bg-bg/70">
          <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
            {f.q}
            <span aria-hidden="true" className="text-dim transition-transform group-open:rotate-45">+</span>
          </summary>
          <p className="px-4 pb-3.5 text-sm leading-relaxed text-dim"><Inline text={f.a} /></p>
        </details>
      ))}
    </div>
  );
}

function ModeBadges() {
  return (
    <ul className="my-4 grid gap-2 sm:grid-cols-3">
      {MODES.map((m) => (
        <li key={m} className={`rounded-2xl border p-3 text-sm ${m === "private" ? "border-accent/35 bg-raised/50" : m === "fast" ? "border-up/30 bg-[#EBFBF4]/60" : "border-line bg-bg/70"}`}>
          <a href={`#mode-${m}`} className="flex min-h-[44px] flex-col justify-center">
            <span className="font-semibold text-ink">{EXECUTION_LABEL[m]}</span>
            <span className="text-xs text-dim">{MODE_HELPER[m]}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Block({ b }: { b: DocBlock }) {
  switch (b.kind) {
    case "p": return <p className="my-3 text-[15px] leading-relaxed text-dim"><Inline text={b.text} /></p>;
    case "sub": return <AnchorHeading id={b.id} level={3}>{b.title}</AnchorHeading>;
    case "list": {
      const L = b.ordered ? "ol" : "ul";
      return <L className={`my-3 space-y-1.5 pl-5 text-[15px] leading-relaxed text-dim ${b.ordered ? "list-decimal" : "list-disc"} marker:text-accent`}>{b.items.map((t, i) => <li key={i}><Inline text={t} /></li>)}</L>;
    }
    case "steps": return <Steps items={b.items} />;
    case "callout": return <Callout tone={b.tone} title={b.title} text={b.text} />;
    case "table": return <CompareTable caption={b.caption} head={b.head} rows={b.rows} />;
    case "glossary": return <GlossaryList terms={b.terms} />;
    case "faq": return <Faq items={b.items} />;
    case "badges": return <ModeBadges />;
  }
}
