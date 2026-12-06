import { EXECUTION_LABEL, type ExecutionMode } from "@/lib/private-er";

const STYLES: Record<ExecutionMode, { pill: string; dot: string }> = {
  standard: {
    pill: "border-line bg-raised text-dim",
    dot: "bg-dim/70",
  },
  fast: {
    pill: "border-up/25 bg-[#EBFBF4] text-up",
    dot: "bg-up",
  },
  private: {
    pill: "border-accent/30 bg-raised text-accent-deep",
    dot: "bg-accent",
  },
};

export function ModeBadge({ mode, className = "" }: { mode: ExecutionMode; className?: string }) {
  const style = STYLES[mode];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${style.pill} ${className}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden="true" />
      {EXECUTION_LABEL[mode]}
    </span>
  );
}
