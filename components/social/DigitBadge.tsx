"use client";
import styles from "./social.module.css";

export function DigitBadge({
  count,
  label,
  className = "",
}: {
  count: number;
  label?: string;
  className?: string;
}) {
  if (count <= 0) return null;
  const display = count > 99 ? "99+" : String(count);
  return (
    <span
      className={`${styles.digitBadge} ${className}`}
      aria-label={label ?? `${count} unread`}
      aria-live="polite"
    >
      <span key={display} className={styles.digitValue}>
        {display}
      </span>
    </span>
  );
}
