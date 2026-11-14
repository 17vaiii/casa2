// src/components/charts/InspectionStrategyBar.tsx
import { useEffect, useRef } from "react";
import * as Plotly from "plotly.js-dist-min";
import type { InspectionStrategyRow } from "@api/types";

interface InspectionStrategyBarProps {
  data: InspectionStrategyRow[];
  height?: number;
}

export function InspectionStrategyBar({ data, height = 320 }: InspectionStrategyBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || !data.length) return;

    const trace = {
      x: data.map(d => d.strategy),
      y: data.map(d => d.recovered_kwh),
      type: "bar" as const,
      text: data.map(d => String(d.hits)),
      textposition: "auto" as const,
      marker: { color: "#38bdf8" },
      hovertemplate: "%{x}<br>Energy Recovered: %{y:,.0f} kWh<br>Hits: %{text}<extra></extra>",
    };

    const layout = {
      title: { text: `Energy Recovered by ${Math.max(...data.map(d => d.visits))} Inspections (simulated truth; label = hits)`, font: { color: "#f1f5f9" } },
      height,
      margin: { l: 10, r: 10, t: 40, b: 10 },
      paper_bgcolor: "#0b1220",
      plot_bgcolor: "#0b1220",
      font: { color: "#cbd5e1", family: "'Plus Jakarta Sans', 'Segoe UI', sans-serif" },
      xaxis: { gridcolor: "#1e293b", color: "#94a3b8" },
      yaxis: { gridcolor: "#1e293b", color: "#94a3b8", title: { text: "Recovered kWh" } },
    };

    Plotly.newPlot(containerRef.current!, [trace], layout, { displayModeBar: false, responsive: true });

    return () => { Plotly.purge(containerRef.current!); };
  }, [data, height]);

  return <div ref={containerRef} className="chart-container" style={{ width: "100%", height }} />;
}