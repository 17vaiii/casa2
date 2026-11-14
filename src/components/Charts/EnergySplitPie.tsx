// src/components/charts/EnergySplitPie.tsx
import { useEffect, useRef } from "react";
import * as Plotly from "plotly.js-dist-min";

interface EnergySplitPieProps {
  meteredMwh: number;
  technicalLossMwh: number;
  ntlMwh: number;
  height?: number;
}

export function EnergySplitPie({ meteredMwh, technicalLossMwh, ntlMwh, height = 300 }: EnergySplitPieProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const trace = {
      labels: ["Metered Consumption", "Technical Loss (est.)", "Suspected NTL (est. residual)"],
      values: [meteredMwh, technicalLossMwh, ntlMwh],
      type: "pie" as const,
      hole: 0.5,
      marker: { colors: ["#3b82f6", "#10b981", "#ef4444"] },
      textinfo: "label+percent" as const,
      textfont: { color: "#f8fafc", size: 12, family: "'Plus Jakarta Sans', 'Segoe UI', sans-serif" },
      hovertemplate: "%{label}<br>%{value:.1f} MWh (%{percent})<extra></extra>",
    };

    const layout = {
      title: { text: "Where Feeder Energy Went (Scoring Window)", font: { color: "#f1f5f9" } },
      height,
      margin: { l: 10, r: 10, t: 40, b: 10 },
      paper_bgcolor: "#0b1220",
      plot_bgcolor: "#0b1220",
      font: { color: "#cbd5e1", family: "'Plus Jakarta Sans', 'Segoe UI', sans-serif" },
      showlegend: true,
      legend: { font: { color: "#cbd5e1" } },
    };

    Plotly.newPlot(containerRef.current!, [trace], layout, { displayModeBar: false, responsive: true });

    return () => { Plotly.purge(containerRef.current!); };
  }, [meteredMwh, technicalLossMwh, ntlMwh, height]);

  return <div ref={containerRef} className="chart-container" style={{ width: "100%", height }} />;
}