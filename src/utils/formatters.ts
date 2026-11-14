// src/utils/formatters.ts
export function formatMw(mw: number): string {
  return `${mw.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MW`;
}

export function formatMwh(mwh: number): string {
  return `${mwh.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MWh`;
}

export function formatPct(pct: number): string {
  return `${pct.toFixed(2)}%`;
}

export function formatKwh(kwh: number): string {
  return kwh.toLocaleString();
}

export function formatScore(score: number): string {
  return score.toFixed(3);
}

export function formatInterval(interval: [number, number] | undefined): string {
  if (!interval) return "-";
  return `${interval[0].toFixed(2)}-${interval[1].toFixed(2)}`;
}