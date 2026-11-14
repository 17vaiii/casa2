// src/components/charts/FeederHeatmap.tsx
import { useEffect, useRef } from "react";
import * as Plotly from "plotly.js-dist-min";
import type { FeederHeatmapRow } from "@api/types";

interface FeederHeatmapProps {
  data: FeederHeatmapRow[];
  height?: number;
}

export function FeederHeatmap({ data, height = 520 }: FeederHeatmapProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || !data.length) return;

    const nodeIds = data.map(d => d.node_id);
    const weeks = Object.keys(data[0]).filter(k => k !== "node_id").sort((a, b) => {
      const na = parseInt(a.replace("wk_", ""));
      const nb = parseInt(b.replace("wk_", ""));
      return na - nb;
    });

    const z = data.map(row => weeks.map(w => row[w] as number));

    const trace = {
      z,
      x: weeks.map(w => w.replace("wk_", "Wk ")),
      y: nodeIds,
      type: "heatmap" as const,
      colorscale: "OrRd",
      colorbar: { title: { text: "Residual %" }, thickness: 15 },
      hovertemplate: "Feeder: %{y}<br>Week: %{x}<br>Residual: %{z:.2f}%<extra></extra>",
    };

    const layout = {
      title: { text: "Unexplained Loss by Feeder and Week (% of input)", font: { color: "#f1f5f9" } },
      height,
      margin: { l: 10, r: 10, t: 40, b: 10 },
      paper_bgcolor: "#0b1220",
      plot_bgcolor: "#0b1220",
      font: { color: "#cbd5e1", family: "'Plus Jakarta Sans', 'Segoe UI', sans-serif" },
      xaxis: { gridcolor: "#1e293b", color: "#94a3b8" },
      yaxis: { gridcolor: "#1e293b", color: "#94a3b8", autorange: "reversed" as const },
    };

    Plotly.newPlot(containerRef.current!, [trace], layout, { displayModeBar: false, responsive: true });

    return () => { Plotly.purge(containerRef.current!); };
  }, [data, height]);

  return <div ref={containerRef} className="chart-container" style={{ width: "100%", height }} />;
}