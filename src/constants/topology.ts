import type { Season } from '../types/api';

export type SubstationId =
  | 'SHARAVATHI'
  | 'SHIMOGA'
  | 'SIRA_KBCROSS'
  | 'NELAMANGALA'
  | 'PEENYA';

export const SUBSTATION_ORDER: SubstationId[] = [
  'SHARAVATHI',
  'SHIMOGA',
  'SIRA_KBCROSS',
  'NELAMANGALA',
  'PEENYA',
];

export const SUBSTATION_KM: Record<SubstationId, number> = {
  SHARAVATHI: 0,
  SHIMOGA: 110,
  SIRA_KBCROSS: 215,
  NELAMANGALA: 320,
  PEENYA: 361,
};

export const CORRIDOR_COORDS_LATLON: Record<SubstationId, [number, number]> = {
  SHARAVATHI: [14.1704, 74.8388],
  SHIMOGA: [13.9299, 75.5681],
  SIRA_KBCROSS: [13.7412, 76.9049],
  NELAMANGALA: [13.0983, 77.3939],
  PEENYA: [13.0213, 77.5283],
};

export const SEASON_PROFILES: Record<
  Season,
  { label: string; loadMult: number; hydroMw: number; tieMw: number; reservoir: string }
> = {
  monsoon: {
    label: 'Monsoon (0.85× load)',
    loadMult: 0.85,
    hydroMw: 900,
    tieMw: 0,
    reservoir: 'High Reservoir',
  },
  post_monsoon: {
    label: 'Post-Monsoon (0.95× load)',
    loadMult: 0.95,
    hydroMw: 600,
    tieMw: 0,
    reservoir: 'Moderate Reservoir',
  },
  summer: {
    label: 'Summer (1.15× load)',
    loadMult: 1.15,
    hydroMw: 350,
    tieMw: 200,
    reservoir: 'Low Reservoir + 200 MW Tie',
  },
};

export interface CorridorLineMeta {
  lineIdx: number;
  sectionIdx: number;
  sectionLabel: string;
  circuit: 'A' | 'B';
  kmStart: number;
  kmEnd: number;
  coords: [[number, number], [number, number]];
}

const TOTAL_KM = 361;
const NUM_SECTIONS = 38;

function interpolateLonLat(km: number): [number, number] {
  for (let i = 0; i < SUBSTATION_ORDER.length - 1; i++) {
    const a = SUBSTATION_ORDER[i];
    const b = SUBSTATION_ORDER[i + 1];
    const kmA = SUBSTATION_KM[a];
    const kmB = SUBSTATION_KM[b];
    if (km >= kmA && km <= kmB) {
      const t = (km - kmA) / (kmB - kmA);
      const [latA, lonA] = CORRIDOR_COORDS_LATLON[a];
      const [latB, lonB] = CORRIDOR_COORDS_LATLON[b];
      return [lonA + t * (lonB - lonA), latA + t * (latB - latA)];
    }
  }
  const [latEnd, lonEnd] = CORRIDOR_COORDS_LATLON.PEENYA;
  return [lonEnd, latEnd];
}

function offsetParallel(
  p1: [number, number],
  p2: [number, number],
  offsetDeg: number
): [[number, number], [number, number]] {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * offsetDeg;
  const ny = (dx / len) * offsetDeg;
  return [
    [p1[0] + nx, p1[1] + ny],
    [p2[0] + nx, p2[1] + ny],
  ];
}

export const CORRIDOR_LINES: CorridorLineMeta[] = Array.from(
  { length: NUM_SECTIONS },
  (_, sectionIdx) => {
    const kmStart = (sectionIdx / NUM_SECTIONS) * TOTAL_KM;
    const kmEnd = ((sectionIdx + 1) / NUM_SECTIONS) * TOTAL_KM;
    const startPt = interpolateLonLat(kmStart);
    const endPt = interpolateLonLat(kmEnd);

    const lineA: CorridorLineMeta = {
      lineIdx: sectionIdx * 2,
      sectionIdx,
      sectionLabel: `S${sectionIdx}`,
      circuit: 'A',
      kmStart,
      kmEnd,
      coords: offsetParallel(startPt, endPt, 0.012),
    };

    const lineB: CorridorLineMeta = {
      lineIdx: sectionIdx * 2 + 1,
      sectionIdx,
      sectionLabel: `S${sectionIdx}`,
      circuit: 'B',
      kmStart,
      kmEnd,
      coords: offsetParallel(startPt, endPt, -0.012),
    };

    return [lineA, lineB];
  }
).flat();
