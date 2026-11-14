// src/components/charts/FeederAnomalyBar.tsx
import { useEffect, useRef } from "react";
import * as Plotly from "plotly.js-dist-min";
import type { FeederBalanceRow } from "@api/types";

interface FeederAnomalyBarProps {
  data: FeederBalanceRow[];
  onBarClick?: (feederId: string) => void;
  height?: number;
}

export function FeederAnomalyBar({ data, onBarClick, height = 360 }: FeederAnomalyBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || !data.length) return;

    const sorted = [...data].sort((a, b) => (b.z || 0) - (a.z || 0)).slice(0, 15);

    const trace = {
      x: sorted.map(d => d.z || 0),
      y: sorted.map(d => d.node_id),
      type: "bar" as const,
      orientation: "h" as const,
      marker: { color: sorted.map(d => (d.flagged ? "#fb7185" : "#f59e0b")) },
      customdata: sorted.map(d => d.node_id),
      hovertemplate: "<b>%{y}</b><br>Z-Score: %{x:.2f}<extra></extra>",
    };

    const layout = {
      title: { text: "Feeder Anomaly Z-Score (Existing Energy-Balance Output)", font: { color: "#f1f5f9" } },
      height,
      margin: { l: 10, r: 12, t: 40, b: 20 },
      paper_bgcolor: "#0b1220",
      plot_bgcolor: "#0b1220",
      font: { color: "#cbd5e1", family: "'Plus Jakarta Sans', 'Segoe UI', sans-serif" },
      xaxis: { gridcolor: "#1e293b", color: "#94a3b8", title: { text: "Z-Score" } },
      yaxis: { gridcolor: "#1e293b", color: "#94a3b8", autorange: "reversed" as const },
    };

    const plotDiv = containerRef.current!;
    Plotly.newPlot(plotDiv, [trace], layout, { displayModeBar: false, responsive: true });

    if (onBarClick) {
      const handler = (event: any) => {
        if (event.points?.[0]?.customdata) {
          onBarClick(event.points[0].customdata);
        }
      };
      const plotlyDiv = plotDiv as unknown as { on?: (event: string, cb: (ev: any) => void) => void; off?: (event: string, cb: (ev: any) => void) => void };
      plotlyDiv.on?.("plotly_click", handler);
      return () => { plotlyDiv.off?.("plotly_click", handler); Plotly.purge(plotDiv); };
    }

    return () => { Plotly.purge(plotDiv); };
  }, [data, height, onBarClick]);

  return <div ref={containerRef} className="chart-container" style={{ width: "100%", height }} />;
}