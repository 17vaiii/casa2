// src/components/ui/Card.tsx
import { clsx } from "clsx";

interface CardProps {
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
  padding?: "none" | "sm" | "md" | "lg";
}

export function Card({ children, className = "", hover = false, padding = "md" }: CardProps) {
  return (
    <div
      className={clsx(
        "metric-card",
        hover && "hover:transform hover:-translate-y-0.5",
        {
          "p-0": padding === "none",
          "p-3": padding === "sm",
          "p-4": padding === "md",
          "p-6": padding === "lg",
        },
        className
      )}
    >
      {children}
    </div>
  );
}

export function MetricCard({
  label,
  value,
  delta,
  deltaColor,
  className = "",
}: {
  label: string;
  value: string | number;
  delta?: string | number;
  deltaColor?: "positive" | "negative";
  className?: string;
}) {
  return (
    <Card className={className}>
      <div className="metric-label">{label}</div>
      <div className="metric-value font-mono">{value}</div>
      {delta !== undefined && (
        <div className={clsx("metric-delta", deltaColor && `metric-delta-${deltaColor}`)}>
          {delta}
        </div>
      )}
    </Card>
  );
}