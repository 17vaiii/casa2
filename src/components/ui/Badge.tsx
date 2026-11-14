// src/components/ui/Badge.tsx
import { clsx } from "clsx";

interface BadgeProps {
  children: React.ReactNode;
  variant?: "success" | "warning" | "danger" | "info" | "violet";
  className?: string;
}

export function Badge({ children, variant = "info", className = "" }: BadgeProps) {
  return (
    <span className={clsx("badge", `badge-${variant}`, className)}>
      {children}
    </span>
  );
}