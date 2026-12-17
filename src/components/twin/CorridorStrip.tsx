// src/components/twin/CorridorStrip.tsx
// The corridor as two rows of cells (circuit A over circuit B) along km 0-361, coloured by loading.
import type { KeyboardEvent } from "react";
import type { CorridorSection } from "@api/types";
import type { Frame } from "@api/twinTypes";
import {
  LOADING_LIMIT_PCT,
  LOADING_RAMP,
  LOADING_WARN_PCT,
  fmt,
  lineLabel,
  loadingFill,
  loadingTone,
  substationsOf,
} from "./format";

export type View = "true" | "est";

const WIDTH = 1000;
const LEFT = 28;
const RIGHT = 14;
const ROW_H = 26;
const ROW_Y = { A: 44, B: 76 } as const;
const AXIS_Y = 112;
const CRITICAL = "#F87171";
const HIGH = "#F59E0B";

interface Props {
  frame: Frame;
  sections: CorridorSection[];
  metered: Set<string>;
  view: View;
  onViewChange: (view: View) => void;
  selected: number;
  onSelect: (line: number) => void;
}

export function CorridorStrip({ frame, sections, metered, view, onViewChange, selected, onSelect }: Props) {
  const totalKm = Math.max(1, ...sections.map((s) => s.km_to));
  const x = (km: number) => LEFT + (km / totalKm) * (WIDTH - LEFT - RIGHT);
  const values = view === "true" ? frame.line_loading_pct : frame.line_loading_pct_est;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = sections.findIndex((s) => s.line_a === selected || s.line_b === selected);
    if (index < 0) return;
    const onA = sections[index].line_a === selected;
    const step: Record<string, [number, boolean]> = {
      ArrowLeft: [Math.max(0, index - 1), onA],
      ArrowRight: [Math.min(sections.length - 1, index + 1), onA],
      ArrowUp: [index, true],
      ArrowDown: [index, false],
    };
    const target = step[event.key];
    if (!target) return;
    event.preventDefault();
    const section = sections[target[0]];
    onSelect(target[1] ? section.line_a : section.line_b);
  };

  const cell = (section: CorridorSection, row: "A" | "B") => {
    const line = row === "A" ? section.line_a : section.line_b;
    const value = values[line];
    const inService = frame.line_in_service[line];
    const tone = loadingTone(value);
    const x0 = x(section.km_from) + 1;
    const width = Math.max(2, x(section.km_to) - x(section.km_from) - 2); // 2px gap between cells
    const hitWidth = Math.max(8, width);
    const y = ROW_Y[row];
    const stroke = !inService ? CRITICAL : tone === "critical" ? CRITICAL : tone === "high" ? HIGH : "none";
    return (
      <g key={line} onClick={() => onSelect(line)} className="cursor-pointer">
        <rect
          x={x0}
          y={y}
          width={width}
          height={ROW_H}
          rx={2}
          fill={inService ? loadingFill(value) : "transparent"}
          stroke={stroke}
          strokeWidth={stroke === "none" ? 0 : 2}
          strokeDasharray={inService ? undefined : "4 3"}
        />
        {line === selected && (
          <rect x={x0 - 3} y={y - 3} width={width + 6} height={ROW_H + 6} rx={3} fill="none" stroke="#DAE2FD" strokeWidth={2} />
        )}
        <rect x={x0 + width / 2 - hitWidth / 2} y={y - 2} width={hitWidth} height={ROW_H + 4} fill="transparent">
          <title>
            {`${lineLabel(sections, line)} · km ${section.km_from}–${section.km_to} · ${
              inService ? `${fmt(value)} % (${view === "true" ? "true" : "estimated"})` : "tripped"
            }`}
          </title>
        </rect>
      </g>
    );
  };

  const substations = substationsOf(sections);
  const ticks = Array.from({ length: Math.floor(totalKm / 50) + 1 }, (_, i) => i * 50);
  const gradient = `linear-gradient(to right, ${LOADING_RAMP.map(([p, c]) => `${c} ${p}%`).join(", ")})`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-body text-body-sm text-dark-on-surface-variant">
          Click a cell or use the arrow keys to inspect a line. Fill = line loading.
        </p>
        <div role="radiogroup" aria-label="Values shown" className="inline-flex rounded border border-dark-outline-variant overflow-hidden">
          {(["est", "true"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={view === option}
              onClick={() => onViewChange(option)}
              className={`px-2.5 py-1 font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary ${
                view === option ? "bg-dark-surface-container-highest text-dark-primary" : "text-dark-on-surface-variant"
              }`}
            >
              {option === "est" ? "Estimated (twin)" : "True (simulator · eval only)"}
            </button>
          ))}
        </div>
      </div>

      <div
        tabIndex={0}
        onKeyDown={move}
        aria-label={`Corridor strip. Selected: ${lineLabel(sections, selected)}. Arrow keys move the selection.`}
        className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary overflow-x-auto"
      >
        <svg viewBox={`0 0 ${WIDTH} 132`} className="w-full min-w-[640px]" role="img" aria-label="Line loading along the corridor">
          {substations.map(({ name, km }) => {
            const sx = x(km);
            const anchor = km === 0 ? "start" : km >= totalKm ? "end" : "middle";
            return (
              <g key={name}>
                <line x1={sx} x2={sx} y1={30} y2={AXIS_Y} stroke="#879298" strokeWidth={1} strokeDasharray="2 3" />
                <circle cx={sx} cy={30} r={4} fill={metered.has(name) ? "#DAE2FD" : "#0B1326"} stroke="#DAE2FD" strokeWidth={1.5} />
                <text x={sx} y={16} textAnchor={anchor} className="fill-dark-on-surface-variant" fontSize={11} fontFamily="Inter, sans-serif">
                  {name}
                </text>
              </g>
            );
          })}
          {(["A", "B"] as const).map((row) => (
            <text key={row} x={4} y={ROW_Y[row] + 17} fontSize={11} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
              {row}
            </text>
          ))}
          {sections.map((section) => [cell(section, "A"), cell(section, "B")])}
          <line x1={x(0)} x2={x(totalKm)} y1={AXIS_Y} y2={AXIS_Y} stroke="#3E484D" />
          {ticks.map((km) => (
            <text key={km} x={x(km)} y={AXIS_Y + 14} textAnchor="middle" fontSize={10} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
              {km}
            </text>
          ))}
          <text x={x(totalKm)} y={AXIS_Y + 14} textAnchor="end" fontSize={10} className="fill-dark-outline" fontFamily="IBM Plex Mono, monospace">
            km
          </text>
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-label text-label-sm text-dark-on-surface-variant">
        <span className="inline-flex items-center gap-2">
          0 %<span className="inline-block w-28 h-2.5 rounded-sm" style={{ background: gradient }} />{LOADING_LIMIT_PCT} %
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 h-3 rounded-sm border-2" style={{ borderColor: HIGH }} /> ≥ {LOADING_WARN_PCT} %
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 h-3 rounded-sm border-2" style={{ borderColor: CRITICAL }} /> ≥ {LOADING_LIMIT_PCT} % (overload)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 h-3 rounded-sm border-2 border-dashed" style={{ borderColor: CRITICAL }} /> tripped
        </span>
        <span className="inline-flex items-center gap-1.5">● metered substation</span>
        <span className="inline-flex items-center gap-1.5">○ unmetered</span>
      </div>

      <details className="font-body text-body-sm text-dark-on-surface-variant">
        <summary className="cursor-pointer font-label text-label-md text-dark-secondary">Table view</summary>
        <div className="max-h-64 overflow-auto mt-2">
          <table className="w-full font-mono text-mono-sm">
            <thead className="text-dark-outline text-left">
              <tr>
                <th className="py-1 pr-2">Section</th>
                <th className="pr-2">km</th>
                <th className="pr-2">A est / true %</th>
                <th>B est / true %</th>
              </tr>
            </thead>
            <tbody>
              {sections.map((s) => (
                <tr key={s.section} className="border-t border-dark-outline-variant">
                  <td className="py-1 pr-2">{s.name}</td>
                  <td className="pr-2">{`${s.km_from}–${s.km_to}`}</td>
                  {[s.line_a, s.line_b].map((line) => (
                    <td key={line} className="pr-2">
                      {frame.line_in_service[line]
                        ? `${fmt(frame.line_loading_pct_est[line])} / ${fmt(frame.line_loading_pct[line])}`
                        : "tripped"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
