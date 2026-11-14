// src/components/map/mapUtils.ts
// MapLibre GL geometry utilities for corridor rendering

import type { CorridorSection, LineLoading, FeederBalanceRow } from "@api/types";
import { SUBSTATIONS, CORRIDOR_COORDS } from "@api/types";

export const INITIAL_VIEWPORT = {
  center: [76.35, 13.55] as [number, number],
  zoom: 7.1,
  pitch: 0,
  bearing: 0,
};

export const MAP_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export function getLineColor(
  loading: number | null,
  isTripped: boolean,
  isSelected: boolean,
  isNeighbor: boolean,
  mode: string
): string {
  if (isSelected) return "#f8fafc";
  if (isNeighbor) return "#34d399";
  if (isTripped || loading === null) return "#c0392b"; // red for tripped
  if (loading >= 95) return "#c0392b"; // red for critical
  if (loading >= 70) return "#f39c12"; // amber for warning
  // Normal loading - use green like Streamlit version
  return "#22c55e"; // green for normal (<70%)
}

export function getFeederMarker(feeder: FeederBalanceRow) {
  const z = feeder.z || 0;
  const flagged = feeder.flagged || false;
  return {
    size: 10 + Math.min(12, Math.max(0, z)),
    color: flagged ? "#fb7185" : "#f59e0b",
    opacity: 0.9,
    label: feeder.node_id,
  };
}

export function corridorCoord(km: number): [number, number] {
  const anchors = Object.entries(SUBSTATIONS);
  for (let i = 0; i < anchors.length - 1; i++) {
    const [, leftKm] = anchors[i];
    const [, rightKm] = anchors[i + 1];
    if (km <= rightKm) {
      const fraction = (km - leftKm) / (rightKm - leftKm);
      const left = CORRIDOR_COORDS[anchors[i][0] as keyof typeof CORRIDOR_COORDS];
      const right = CORRIDOR_COORDS[anchors[i + 1][0] as keyof typeof CORRIDOR_COORDS];
      return [
        left[1] + fraction * (right[1] - left[1]),
        left[0] + fraction * (right[0] - left[0]),
      ];
    }
  }
  const last = CORRIDOR_COORDS[anchors[anchors.length - 1][0] as keyof typeof CORRIDOR_COORDS];
  return [last[1], last[0]];
}

export function parallelCoord(
  km: number,
  kmFrom: number,
  kmTo: number,
  offsetKm: number
): [number, number] {
  const [lon, lat] = corridorCoord(km);
  const [startLon, startLat] = corridorCoord(kmFrom);
  const [endLon, endLat] = corridorCoord(kmTo);

  const midLat = (startLat + endLat) / 2;
  const northKm = (endLat - startLat) * 111.0;
  const eastKm = (endLon - startLon) * 111.0 * Math.max(0.2, Math.cos(midLat * Math.PI / 180));
  const length = Math.max(Math.sqrt(eastKm * eastKm + northKm * northKm), 1e-9);

  const offsetEast = -northKm / length * offsetKm;
  const offsetNorth = eastKm / length * offsetKm;

  const newLat = lat + offsetNorth / 111.0;
  const newLon = lon + offsetEast / (111.0 * Math.max(0.2, Math.cos(newLat * Math.PI / 180)));

  return [newLon, newLat];
}

export function getCircuitGeometry(
  kmFrom: number,
  kmTo: number,
  circuit: "A" | "B"
): GeoJSON.LineString {
  const offset = circuit === "A" ? 0.35 : -0.35;
  const start = parallelCoord(kmFrom, kmFrom, kmTo, offset);
  const end = parallelCoord(kmTo, kmFrom, kmTo, offset);
  return { type: "LineString", coordinates: [start, end] };
}

export function getCircuitMidpoint(kmFrom: number, kmTo: number, circuit: "A" | "B"): [number, number] {
  const midKm = (kmFrom + kmTo) / 2;
  const offset = circuit === "A" ? 0.35 : -0.35;
  return parallelCoord(midKm, kmFrom, kmTo, offset);
}

export function buildCorridorSourceData(sections: CorridorSection[]) {
  const features: GeoJSON.Feature[] = [];

  for (const section of sections) {
    // Circuit A line
    features.push({
      type: "Feature",
      geometry: getCircuitGeometry(section.km_from, section.km_to, "A"),
      properties: {
        line_id: section.line_a,
        section: section.section,
        circuit: "A",
        name: section.name,
        type: "line",
        color: "#22c55e" // initial green color (normal)
      },
    });

    // Circuit B line
    features.push({
      type: "Feature",
      geometry: getCircuitGeometry(section.km_from, section.km_to, "B"),
      properties: {
        line_id: section.line_b,
        section: section.section,
        circuit: "B",
        name: section.name,
        type: "line",
        color: "#22c55e" // initial green color (normal)
      },
    });

    // Circuit A marker (midpoint)
    const midA = getCircuitMidpoint(section.km_from, section.km_to, "A");
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: midA },
      properties: { line_id: section.line_a, type: "line", color: "#22c55e" },
    });

    // Circuit B marker (midpoint)
    const midB = getCircuitMidpoint(section.km_from, section.km_to, "B");
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: midB },
      properties: { line_id: section.line_b, type: "line", color: "#22c55e" },
    });
  }

  return { type: "FeatureCollection", features } as GeoJSON.FeatureCollection;
}

export function buildSubstationSourceData() {
  const names = Object.keys(SUBSTATIONS);
  return {
    type: "FeatureCollection",
    features: names.map(name => ({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: CORRIDOR_COORDS[name as keyof typeof CORRIDOR_COORDS].slice().reverse()
      },
      properties: {
        name,
        km: SUBSTATIONS[name as keyof typeof SUBSTATIONS],
        type: "substation"
      },
    })),
  } as GeoJSON.FeatureCollection;
}

export function buildFeederSourceData(feeders: FeederBalanceRow[], selectedFeeder?: string | null) {
  const visible = selectedFeeder
    ? feeders.filter(f => f.node_id === selectedFeeder)
    : feeders;

  const subFeeders: Record<string, FeederBalanceRow[]> = {};
  for (const feeder of visible) {
    const sub = Object.keys(SUBSTATIONS).find(s => feeder.node_id.startsWith(s + "_"));
    if (sub) {
      subFeeders[sub] = subFeeders[sub] || [];
      subFeeders[sub].push(feeder);
    }
  }

  const features: GeoJSON.Feature[] = [];
  const lineCoords: [number, number][] = [];

  for (const [sub, fRows] of Object.entries(subFeeders)) {
    const baseCoord = CORRIDOR_COORDS[sub as keyof typeof CORRIDOR_COORDS];
    const nSub = fRows.length;

    for (let k = 0; k < fRows.length; k++) {
      const feeder = fRows[k];
      const angle = (2 * Math.PI * k) / nSub - Math.PI / 2;
      const radius = nSub <= 8 ? 0.048 : (k % 2 === 0 ? 0.042 : 0.075);

      const fLat = baseCoord[0] + radius * Math.sin(angle);
      const fLon = baseCoord[1] + (radius / Math.max(0.2, Math.cos(baseCoord[0] * Math.PI / 180))) * Math.cos(angle);

      lineCoords.push([baseCoord[1], baseCoord[0]], [fLon, fLat], [NaN, NaN]);

      const score = feeder.z || 0;
      const flagged = feeder.flagged || false;

      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [fLon, fLat] },
        properties: {
          feeder_id: feeder.node_id,
          z: score,
          flagged,
          size: 10 + Math.min(12, Math.max(0, score)),
          color: flagged ? "#fb7185" : "#f59e0b",
          type: "feeder",
        },
      });
    }
  }

  return {
    features: { type: "FeatureCollection", features } as GeoJSON.FeatureCollection,
    lineCoords: lineCoords.filter(([lon]) => !isNaN(lon)),
  };
}

export function buildBusSourceData(busKm: Record<number, number>, affectedBuses: number[] = []) {
  const features: GeoJSON.Feature[] = [];
  for (const [bus, km] of Object.entries(busKm)) {
    const coord = corridorCoord(km);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: coord },
      properties: {
        bus_id: parseInt(bus),
        affected: affectedBuses.includes(parseInt(bus)),
        type: "bus"
      },
    });
  }
  return { type: "FeatureCollection", features } as GeoJSON.FeatureCollection;
}

export function buildDemoFeederSourceData(feederId: string) {
  const sub = Object.keys(SUBSTATIONS).find(s => feederId.startsWith(s + "_"));
  if (!sub) return null;

  const baseCoord = CORRIDOR_COORDS[sub as keyof typeof CORRIDOR_COORDS];
  const demoLat = baseCoord[0] + 0.085;
  const demoLon = baseCoord[1];

  return {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      geometry: { type: "Point", coordinates: [demoLon, demoLat] },
      properties: {
        feeder_id: feederId,
        type: "feeder",
        demo: true
      },
    }],
  } as GeoJSON.FeatureCollection;
}