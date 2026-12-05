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
  primary: "bg-accent text-bg hover:brightness-110", up: "bg-up text-bg hover:brightness-110", down: "bg-down text-bg hover:brightness-110",
  plain: "bg-raised text-ink border border-line hover:border-dim", ghost: "text-dim hover:text-ink",
};
export function Button({ tone = "plain", className = "", onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof tones; onClick?: () => unknown }) {
  const [busy, setBusy] = useState(false);
  return (
    <button {...p} disabled={p.disabled || busy} onClick={async () => { setBusy(true); try { await onClick?.(); } finally { setBusy(false); } }}
      className={`rounded-lg px-3.5 py-2 text-sm font-medium whitespace-nowrap transition disabled:opacity-40 ${tones[tone]} ${className}`} />
  );
}
export const Card = ({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`rounded-xl border border-line bg-panel p-5 ${className}`}>
    {title && <div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-semibold">{title}</h2>{aside}</div>}
    {children}
  </section>
);
export const Field = ({ label, unit, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; unit?: string }) => (
  <label className="block text-sm text-dim">{label}
    <span className="mt-1.5 flex items-center rounded-lg border border-line bg-bg px-3 focus-within:border-accent">
      <input {...p} className="w-full min-w-0 bg-transparent py-2.5 text-ink outline-none" />{unit && <span className="pl-2">{unit}</span>}
    </span>
  </label>
);
export const Row = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-dim">{k}</span><span className="text-right">{children}</span></div>
);
/** Which network something belongs to. Data is read from mainnet, transactions only go to devnet. */
export const Net = ({ on }: { on: "mainnet" | "devnet" }) => (
  <span className={`rounded border px-1.5 py-0.5 text-xs font-normal whitespace-nowrap ${on === "mainnet" ? "border-accent/50 text-accent" : "border-warn/50 text-warn"}`}>{on === "mainnet" ? "mainnet data" : "devnet trading"}</span>
);
/** Pictures come from our own server (app/api/image). A missing one leaves an empty circle. */
export const Logo = ({ src, className = "size-5 rounded-full" }: { src?: string | null; className?: string }) => {
  const [bad, setBad] = useState(false);
  return src && !bad ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} className={`shrink-0 object-cover ${className}`} /> : <span className={`shrink-0 bg-line ${className}`} />;
};
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-dim">{children}</p>;
export const Wallet = ({ a }: { a: string }) => <Link href={`/profile/${a}`} title={a} className="font-medium hover:text-accent">{short(a)}</Link>;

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
      <span className={big ? "text-4xl font-semibold" : "font-medium"}>{text}</span>
      {big && total && <span className="mt-3 block h-1.5 rounded-full bg-line"><span className="block h-full rounded-full bg-warn transition-all duration-500" style={{ width: `${Math.min(100, (left / total) * 100)}%` }} /></span>}
    </span>
  );
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const f = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/70 p-4" onClick={onClose}>
      <div role="dialog" aria-label={title} className="w-full max-w-md rounded-xl border border-line bg-panel p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold">{title}</h2>{children}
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
    <Card className="mx-auto mt-10 max-w-md text-center">
      <p className="mb-5 text-dim">{why}</p>
      {me ? <><Button tone="primary" onClick={signIn}>Sign in with wallet</Button><p className="mt-3 text-xs text-dim">Free signature. No transaction.</p></> : <ConnectButton />}
    </Card>
  );
}
