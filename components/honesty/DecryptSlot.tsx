import type { ReactNode } from "react";

/**
 * Placeholder for integration swap with `components/landing/DecryptText.tsx`.
 * Renders plain text with zero layout shift and respects reduced motion.
 */
export function DecryptSlot({
  text,
  className = "",
  as: Tag = "span",
  children,
}: {
  text?: string;
  className?: string;
  as?: "span" | "p" | "h1" | "h2" | "div";
  children?: ReactNode;
}) {
  return <Tag className={className}>{text ?? children}</Tag>;
}
