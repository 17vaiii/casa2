// src/components/ui/Expander.tsx
import { clsx } from "clsx";

interface ExpanderProps {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
}

export function Expander({ title, children, defaultOpen = false, className = "" }: ExpanderProps) {
  return (
    <details className={clsx("expander", className)} open={defaultOpen}>
      <summary>{title}</summary>
      <div className="expander-content">{children}</div>
    </details>
  );
}