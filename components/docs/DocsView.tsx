"use client";
/** /docs: sticky table of contents with the active section highlighted (desktop), a collapsible
 *  "On this page" menu (below 1024px), a cheap search, and the sections from lib/docs-content.ts. */
import { useEffect, useMemo, useRef, useState } from "react";
import { DOCS, searchDocs, type DocSection } from "@/lib/docs-content";
import { AnchorHeading, Block } from "./blocks";

function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-nav-h")) || 64;
    const visible = new Map<string, number>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = e.target.id.replace(/^sec-/, "");
        if (e.isIntersecting) visible.set(id, e.boundingClientRect.top);
        else visible.delete(id);
      }
      // The first section (in page order) that is on screen wins.
      const first = ids.find((id) => visible.has(id));
      if (first) setActive(first);
    }, { rootMargin: `-${Math.round(navH + 80)}px 0px -55% 0px` });
    for (const id of ids) { const el = document.getElementById(`sec-${id}`); if (el) io.observe(el); }
    return () => io.disconnect();
  }, [ids]);
  return [active, setActive] as const;
}

function Search({ onPick }: { onPick?: () => void }) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => searchDocs(q), [q]);
  return (
    <div role="search">
      <label className="block">
        <span className="sr-only">Search the docs</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search docs…"
          className="min-h-[44px] w-full rounded-2xl border border-line bg-bg/80 px-3.5 text-sm text-ink outline-none placeholder:text-dim/70 focus:border-accent focus:bg-panel focus:ring-2 focus:ring-accent/20"
        />
      </label>
      {q.trim() && (
        <div className="mt-2" aria-live="polite">
          {hits.length ? (
            <ul className="space-y-0.5">
              {hits.slice(0, 8).map((h) => (
                <li key={h.id}>
                  <a href={`#${h.id}`} onClick={() => { setQ(""); onPick?.(); }} className="flex min-h-[44px] flex-col justify-center rounded-xl px-3 py-1.5 text-sm text-ink hover:bg-raised lg:min-h-[36px]">
                    <span className="font-medium">{h.title}</span>
                    {h.parent && <span className="text-[11px] text-dim">in {h.parent}</span>}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 text-xs text-dim">No matches. Try a simpler word, like &ldquo;fee&rdquo; or &ldquo;private&rdquo;.</p>
          )}
        </div>
      )}
    </div>
  );
}

function Toc({ docs, active, onPick }: { docs: DocSection[]; active: string; onPick?: (id: string) => void }) {
  return (
    <ul className="space-y-0.5">
      {docs.map((s) => {
        const on = s.id === active;
        return (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              aria-current={on ? "location" : undefined}
              onClick={() => onPick?.(s.id)}
              className={`flex min-h-[44px] items-center rounded-xl border-l-2 px-3 text-sm transition-colors lg:min-h-[34px] ${on ? "border-accent bg-raised/70 font-semibold text-ink" : "border-transparent text-dim hover:bg-raised/40 hover:text-ink"}`}
            >
              {s.title}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function DocsView() {
  const ids = useMemo(() => DOCS.map((s) => s.id), []);
  const [active, setActive] = useActiveSection(ids);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const current = DOCS.find((s) => s.id === active) ?? DOCS[0];

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const pick = (id: string) => { setActive(id); setMenu(false); };

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-6">
        <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
          Docs
        </span>
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">How Stalkit works</h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-dim">Everything in plain words: modes, prices, fees, privacy and what to do when something goes wrong.</p>
      </header>

      {/* Below 1024px: collapsible "On this page" menu, pinned under the app header. */}
      <div ref={menuRef} className="sticky top-[var(--app-nav-h,64px)] z-20 -mx-4 mb-5 border-y border-line/80 bg-panel/95 px-4 py-2 backdrop-blur-md sm:-mx-5 sm:px-5 lg:hidden" data-docs-mobile-toc>
        <button
          type="button"
          aria-expanded={menu}
          aria-controls="docs-mobile-menu"
          onClick={() => setMenu((m) => !m)}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-sm"
        >
          <span className="min-w-0">
            <span className="block text-[11px] font-semibold tracking-wide text-dim uppercase">On this page</span>
            <span className="block truncate font-semibold text-ink">{current.title}</span>
          </span>
          <span aria-hidden="true" className={`text-dim transition-transform ${menu ? "rotate-180" : ""}`}>▾</span>
        </button>
        {menu && (
          <div id="docs-mobile-menu" className="max-h-[65vh] overflow-y-auto overscroll-contain pt-2 pb-2">
            <Search onPick={() => setMenu(false)} />
            <nav aria-label="On this page" className="mt-3"><Toc docs={DOCS} active={active} onPick={pick} /></nav>
          </div>
        )}
      </div>

      <div className="lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10">
        <aside className="hidden lg:block">
          <div className="sticky top-[calc(var(--app-nav-h,64px)+16px)] max-h-[calc(100vh-var(--app-nav-h,64px)-32px)] space-y-4 overflow-y-auto pr-1 pb-4">
            <Search />
            <nav aria-label="Table of contents">
              <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-dim uppercase">On this page</p>
              <Toc docs={DOCS} active={active} onPick={setActive} />
            </nav>
          </div>
        </aside>

        <div className="min-w-0 space-y-5">
          {DOCS.map((s) => (
            <section key={s.id} id={`sec-${s.id}`} aria-labelledby={s.id} className="studio-card p-5 sm:p-7">
              <AnchorHeading id={s.id} level={2}>{s.title}</AnchorHeading>
              <p className="mt-1 text-sm text-dim">{s.summary}</p>
              <div className="mt-3">{s.blocks.map((b, i) => <Block key={i} b={b} />)}</div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
