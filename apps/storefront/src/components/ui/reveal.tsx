import type { ElementType, ReactNode } from "react";

/**
 * Soft rise + fade entrance via the shared `.reveal` CSS animation (packages/ui globals).
 * Server-rendered and visible without JS — no IntersectionObserver, no hidden SSR state —
 * so LCP/FCP never wait on hydration. `prefers-reduced-motion` is handled in the CSS.
 */
export function Reveal({
  children,
  delay = 0,
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  as?: ElementType;
}) {
  return (
    <Tag style={{ animationDelay: `${delay}ms` }} className={`reveal ${className}`}>
      {children}
    </Tag>
  );
}
