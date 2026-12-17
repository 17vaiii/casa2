// src/components/twin/Sparkline.tsx
// One line's loading over the last ticks: true (solid) vs estimated (dashed), with a hover readout.
import { useState } from "react";
import type { PointerEvent } from "react";
import { SERIES_COLOR, fmt } from "./format";

export interface SparkPoint {
  tick: number;
  simTime: string;
  value: number | null;
  estimate: number | null;
}

const W = 320;
const H = 84;
const PAD = { left: 30, right: 6, top: 6, bottom: 14 };

function path(points: SparkPoint[], pick: (p: SparkPoint) => number | null, x: (i: number) => number, y: (v: number) => number) {
  let d = "";
  let pen = false;
  points.forEach((point, i) => {
    const v = pick(point);
    if (v === null) {
      pen = false; // gaps stay gaps
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

export function Sparkline({ points }: { points: SparkPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const values = points.flatMap((p) => [p.value, p.estimate]).filter((v): v is number => v !== null);
  if (points.length < 2 || values.length === 0) {
    return <p className="font-body text-body-sm text-dark-outline">Collecting ticks…</p>;
  }
  const top = Math.max(10, Math.ceil((Math.max(...values) * 1.1) / 10) * 10);
  const x = (i: number) => PAD.left + (i / (points.length - 1)) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);
  const shown = hover === null ? points.length - 1 : hover;
  const point = points[shown];

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };

  return (
    <div className="flex flex-col gap-1.5">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none"
        role="img"
        aria-label={`Loading over the last ${points.length} ticks, true and estimated`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {[0, top].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="#3E484D" strokeWidth={1} />
            <text x={PAD.left - 4} y={y(v) + 3} textAnchor="end" fontSize={9} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
              {v}%
            </text>
          </g>
        ))}
        <path d={path(points, (p) => p.value, x, y)} fill="none" stroke={SERIES_COLOR.true} strokeWidth={2} strokeLinejoin="round" />
        <path
          d={path(points, (p) => p.estimate, x, y)}
          fill="none"
          stroke={SERIES_COLOR.est}
          strokeWidth={2}
          strokeDasharray="5 3"
          strokeLinejoin="round"
        />
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} stroke="#BDC8CE" strokeWidth={1} />}
        <text x={PAD.left} y={H - 2} fontSize={9} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
          {points[0].simTime}
        </text>
        <text x={W - PAD.right} y={H - 2} textAnchor="end" fontSize={9} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
          {points[points.length - 1].simTime}
        </text>
      </svg>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-mono-sm text-dark-on-surface-variant">
        <span>{`${point.simTime} (tick ${point.tick})`}</span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-4 h-0.5" style={{ background: SERIES_COLOR.est }} />
          {`est ${fmt(point.estimate)} %`}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-4 h-0.5" style={{ background: SERIES_COLOR.true }} />
          {`true ${fmt(point.value)} %`}
        </span>
      </div>
    </div>
  );
}
