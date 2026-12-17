// src/components/twin/format.tsx
// Shared helpers and small pieces for the digital-twin page. Display thresholds only: no data.
import type { ReactNode } from "react";
import type { CorridorSection } from "@api/types";
import type { Series } from "@api/twinTypes";

/** Display thresholds for line loading, in % of the thermal rating. */
export const LOADING_WARN_PCT = 80;
export const LOADING_LIMIT_PCT = 100;

/** Two-series palette (true vs estimated), validated for the dark surface. */
export const SERIES_COLOR = { true: "#8B5CF6", est: "#0891B2" } as const;

/** One-hue sequential ramp for loading, built from the app's primary tokens: dark = light load. */
export const LOADING_RAMP: readonly (readonly [number, string])[] = [
  [0, "#0F2A3A"],
  [25, "#006780"],
  [50, "#269DBE"],
  [75, "#6CD3F7"],
  [100, "#C7F0FF"],
];

function channels(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function mix(a: string, b: string, t: number): string {
  const [ca, cb] = [channels(a), channels(b)];
  return `#${ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

export function loadingFill(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "#2D3449";
  const value = Math.max(0, Math.min(100, pct));
  for (let i = 1; i < LOADING_RAMP.length; i += 1) {
    const [p0, c0] = LOADING_RAMP[i - 1];
    const [p1, c1] = LOADING_RAMP[i];
    if (value <= p1) return mix(c0, c1, (value - p0) / (p1 - p0));
  }
  return LOADING_RAMP[LOADING_RAMP.length - 1][1];
}

export type Tone = "normal" | "high" | "critical" | "unavailable";

export function loadingTone(pct: number | null): Tone {
  if (pct === null) return "unavailable";
  if (pct >= LOADING_LIMIT_PCT) return "critical";
  return pct >= LOADING_WARN_PCT ? "high" : "normal";
}

export function fmt(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(digits);
}

export function seriesMax(series: Series): number | null {
  const values = series.filter((v): v is number => v !== null);
  return values.length ? Math.max(...values) : null;
}

export function sectionOf(sections: CorridorSection[], line: number): CorridorSection | undefined {
  return sections.find((s) => s.line_a === line || s.line_b === line);
}

export function lineLabel(sections: CorridorSection[], line: number): string {
  const section = sectionOf(sections, line);
  if (!section) return `Line ${line}`;
  return `${section.name} · circuit ${section.line_a === line ? "A" : "B"}`;
}

export interface Substation {
  name: string;
  km: number;
}

/** Named (non-tap) buses and their km position, read from the section names. */
export function substationsOf(sections: CorridorSection[]): Substation[] {
  const found = new Map<string, number>();
  for (const section of sections) {
    const [from, to] = section.name.split("-");
    for (const [name, km] of [[from, section.km_from], [to, section.km_to]] as const) {
      if (name && !name.startsWith("TAP_") && !found.has(name)) found.set(name, km);
    }
  }
  return [...found].map(([name, km]) => ({ name, km }));
}

const TONE_CLASS: Record<Tone, string> = {
  normal: "border-status-normal text-status-normal",
  high: "border-status-high text-status-high",
  critical: "border-status-critical text-status-critical",
  unavailable: "border-status-unavailable text-status-unavailable",
};

/** Status is never colour alone: every badge carries an icon and a label. */
export function Badge({ tone, icon, children }: { tone: Tone; icon: string; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border bg-dark-surface-container-low font-label text-label-sm ${TONE_CLASS[tone]}`}
    >
      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">{icon}</span>
      {children}
    </span>
  );
}

export function EvalOnly() {
  return (
    <span
      title="Uses the simulator's ground truth, which a real twin would not have. For evaluation only."
      className="px-1.5 py-0.5 rounded bg-dark-tertiary-container/30 border border-dark-tertiary/50 text-dark-tertiary font-label text-label-sm"
    >
      eval only
    </span>
  );
}

export function Card({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-3 min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-title text-title-sm text-dark-on-surface">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export const buttonClass =
  "inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-dark-outline-variant bg-dark-surface-container-high text-dark-on-surface font-label text-label-md hover:bg-dark-surface-container-highest disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary";

export const inputClass =
  "px-2 py-1.5 rounded border border-dark-outline-variant bg-dark-surface-container-low text-dark-on-surface font-mono text-mono-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary";
