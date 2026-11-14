// src/components/ui/Alert.tsx
import { clsx } from "clsx";

interface AlertProps {
  children: React.ReactNode;
  variant?: "info" | "warning" | "success" | "error";
  className?: string;
}

export function Alert({ children, variant = "info", className = "" }: AlertProps) {
  return (
    <div className={clsx("alert", `alert-${variant}`, className)}>
      {children}
    </div>
  );
}