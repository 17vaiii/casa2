// src/components/panels/MetricCards.tsx
import { MetricCard } from "@components/ui";

interface MetricCardsProps {
  cards: Array<{
    label: string;
    value: string | number;
    delta?: string | number;
    deltaColor?: "positive" | "negative";
  }>;
}

export function MetricCards({ cards }: MetricCardsProps) {
  return (
    <div className={`grid-${cards.length} gap-3`}>
      {cards.map((card, i) => (
        <MetricCard key={i} {...card} />
      ))}
    </div>
  );
}