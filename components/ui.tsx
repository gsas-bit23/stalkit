"use client";
import Link from "next/link";
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useApp } from "./app-state";

export const money = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Prices and sizes span BTC to sub-cent tokens, so decimals follow the magnitude. */
const decimals = (n: number) => (n >= 1 || n <= 0 ? 2 : Math.min(10, 3 - Math.floor(Math.log10(n))));
export const price$ = (n: number) => `$${money(n, decimals(n))}`;
export const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : n >= 1 ? 3 : 5 });
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const ago = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};

const tones = {
  primary: "studio-btn-primary",
  up: "studio-btn-up",
  down: "studio-btn-down",
  plain: "studio-btn-plain",
  ghost: "text-dim hover:bg-raised hover:text-ink",
};

export function Button({ tone = "plain", className = "", onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones; onClick?: () => unknown }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      {...p}
      disabled={p.disabled || busy}
      onClick={async () => { setBusy(true); try { await onClick?.(); } finally { setBusy(false); } }}
      className={`studio-btn inline-flex min-h-[44px] items-center justify-center rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${tones[tone]} ${className}`}
    />
  );
}

export const Card = ({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`studio-card p-5 sm:p-6 ${className}`}>
    {title && (
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <h2 className="min-w-[12rem] flex-1 text-lg font-bold text-ink">{title}</h2>
        {aside && <div className="shrink-0">{aside}</div>}
      </div>
    )}
    {children}
  </section>
);

export const PageHeader = ({
  badge,
  title,
  subtitle,
  aside,
  className = "",
}: {
  badge?: string;
  title: ReactNode;
  subtitle?: string;
  aside?: ReactNode;
  className?: string;
}) => (
  <header
    className={`studio-card flex flex-col items-start justify-between gap-4 overflow-hidden bg-gradient-to-r from-panel via-[#FAF8FF] to-raised/90 p-5 sm:flex-row sm:items-center sm:p-6 ${className}`}
  >
    <div className="min-w-0">
      {badge && (
        <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-xs font-semibold text-accent-deep">
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
          {badge}
        </span>
      )}
      <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{title}</h1>
      {subtitle && <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-dim">{subtitle}</p>}
    </div>
    {aside && <div className="shrink-0">{aside}</div>}
  </header>
);

export const Field = ({ label, unit, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; unit?: string }) => (
  <label className="block text-sm font-medium text-dim">
    {label}
    <span className="mt-1.5 flex min-h-[44px] items-center rounded-2xl border border-line bg-bg/80 px-3.5 transition-colors focus-within:border-accent focus-within:bg-panel focus-within:ring-2 focus-within:ring-accent/20">
      <input {...p} className="min-h-[44px] w-full min-w-0 bg-transparent py-2.5 text-sm text-ink placeholder:text-dim/60 outline-none" />
      {unit && <span className="pl-2 font-mono text-xs font-medium text-dim">{unit}</span>}
    </span>
  </label>
);

export const Row = ({ k, children }: { k: ReactNode; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
    <span className="inline-flex items-center gap-1 text-dim">{k}</span>
    <span className="text-right font-mono text-sm font-medium text-ink">{children}</span>
  </div>
);

/** Which network something belongs to. Data is read from mainnet, transactions only go to devnet. */
export const Net = ({ on }: { on: "mainnet" | "devnet" }) => (
  <span
    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${
      on === "mainnet"
        ? "border-accent/30 bg-raised text-[#5234D6]"
        : "border-warn/35 bg-[#FFF4E2] text-[#8F5A0E]"
    }`}
  >
    {on === "mainnet" ? "mainnet data" : "devnet trading"}
  </span>
);

/** Pictures come from our own server (app/api/image). A missing one leaves an empty circle. */
export const Logo = ({ src, fallback, className = "size-6 rounded-full" }: { src?: string | null; fallback?: string | null; className?: string }) => {
  const [bad, setBad] = useState(0);
  const url = [src, fallback].filter(Boolean)[bad];
  return url
    ? <img src={url} alt="" loading="lazy" onError={() => setBad((n) => n + 1)} className={`shrink-0 object-cover ${className}`} />
    : <span className={`shrink-0 bg-raised ring-1 ring-line ${className}`} />;
};

export const Empty = ({ children, hint }: { children: ReactNode; hint?: string }) => (
  <div className="animate-fade-up flex flex-col items-center justify-center rounded-2xl border border-line/70 bg-bg/70 px-6 py-8 text-center">
    <img
      src="/art/studio-asset-480.webp"
      alt=""
      decoding="async"
      className="mb-3 h-24 w-auto object-contain drop-shadow-[0_12px_18px_rgba(45,31,112,0.14)]"
    />
    <p className="max-w-sm text-sm font-medium text-ink">{children}</p>
    {hint && <p className="mt-1 max-w-sm text-xs text-dim">{hint}</p>}
  </div>
);

export const Wallet = ({ a }: { a: string }) => (
  <Link href={`/profile/${a}`} title={a} className="font-mono font-medium text-ink underline decoration-line underline-offset-2 transition-colors hover:text-accent-deep hover:decoration-accent">
    {short(a)}
  </Link>
);

export function useNow() {
  const [now, set] = useState(() => Date.now() / 1000);
  useEffect(() => { const t = setInterval(() => set(Date.now() / 1000), 500); return () => clearInterval(t); }, []);
  return now;
}

export function Countdown({ until, total, big }: { until: number; total?: number; big?: boolean }) {
  const left = Math.max(0, Math.ceil(until - useNow()));
  const text = left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Unlocked";
  return (
    <span className={big ? "block" : ""} suppressHydrationWarning>
      <span className={big ? "font-mono text-4xl font-semibold text-ink" : "font-mono font-medium text-ink"}>{text}</span>
      {big && total && (
        <span className="mt-3 block h-2 rounded-full bg-raised">
          <span className="block h-full rounded-full bg-warn transition-all duration-500" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} />
        </span>
      )}
    </span>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-[#19143A]/35 p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label={title} className="studio-card animate-fade-up w-full max-w-md !rounded-[28px] p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-xl font-bold text-ink">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function ConnectButton({ children = "Connect wallet", className }: { children?: ReactNode; className?: string }) {
  const { setVisible } = useWalletModal();
  return <Button tone="primary" className={className} onClick={() => setVisible(true)}>{children}</Button>;
}

/** Shows `children` only once the wallet is connected (and, for social pages, signed in). */
export function Gate({ why, social, children }: { why: string; social?: boolean; children: ReactNode }) {
  const { me, session, signIn } = useApp();
  if (me && (!social || session)) return <>{children}</>;
  return (
    <Card className="animate-fade-up mt-6 text-center sm:py-10">
      <div className="mx-auto mb-4 flex size-24 items-center justify-center rounded-3xl bg-raised/80 p-3">
        <img src="/art/studio-asset-480.webp" alt="" decoding="async" className="h-full w-auto object-contain drop-shadow-[0_10px_14px_rgba(45,31,112,0.16)]" />
      </div>
      <span className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1 text-xs font-semibold text-accent-deep">
        <span className="size-1.5 rounded-full bg-accent" />
        {me ? "Wallet signature" : "Wallet needed"}
      </span>
      <p className="mx-auto mb-6 max-w-md text-sm leading-relaxed text-dim">{why}</p>
      {me ? (
        <>
          <Button tone="primary" className="w-full sm:w-auto sm:px-7" onClick={signIn}>Sign in with wallet</Button>
          <p className="mt-3 text-xs text-dim">Free signature. No transaction.</p>
        </>
      ) : (
        <ConnectButton className="w-full sm:w-auto sm:px-7" />
      )}
    </Card>
  );
}
