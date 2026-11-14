// src/components/map/CorridorMap.tsx
// Main MapLibre GL corridor map component

import { useEffect, useRef, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CorridorSection, LineLoading, FeederBalanceRow } from "@api/types";
import { SUBSTATIONS, CORRIDOR_COORDS, SEASON_HYDRO_MW } from "@api/types";

type Map = maplibregl.Map;
type MapMouseEvent = maplibregl.MapMouseEvent;
type GeoJSONSource = maplibregl.GeoJSONSource;
import {
  INITIAL_VIEWPORT,
  MAP_STYLE,
  buildCorridorSourceData,
  buildSubstationSourceData,
  buildFeederSourceData,
  buildBusSourceData,
  buildDemoFeederSourceData,
  getLineColor,
} from "./mapUtils";

interface CorridorMapProps {
  sections: CorridorSection[];
  lineLoadings: LineLoading[];
  trippedLines?: number[];
  selectedLine?: number | null;
  neighborLines?: number[];
  feederData?: FeederBalanceRow[];
  selectedFeeder?: string | null;
  demoFeeder?: string | null;
  loadingOverride?: Record<number, number>;
  affectedBuses?: number[];
  mode: "grid-resilience" | "loss-theft" | "combined";
  onLineSelect: (lineId: number) => void;
  onFeederSelect: (feederId: string) => void;
  onSubstationSelect: (substation: string) => void;
  onBusSelect: (busId: number) => void;
  busKm?: Record<number, number>;
}

export function CorridorMap(props: CorridorMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const initializedRef = useRef(false);

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: INITIAL_VIEWPORT.center,
      zoom: INITIAL_VIEWPORT.zoom,
      pitch: INITIAL_VIEWPORT.pitch,
      bearing: INITIAL_VIEWPORT.bearing,
    });

    map.on("load", () => {
      addCorridorLayers(map, props);
      addSubstationLayer(map);
      if (props.mode !== "grid-resilience" && props.feederData) {
        addFeederLayer(map, props);
      }
      if (props.busKm) {
        addBusLayer(map, props);
      }
      if (props.demoFeeder) {
        addDemoFeederLayer(map, props.demoFeeder);
      }
      initializedRef.current = true;
    });

    map.on("click", handleMapClick);

    mapRef.current = map;
    return () => {
      map.off("click", handleMapClick);
      map.remove();
      mapRef.current = null;
      initializedRef.current = false;
    };
  }, []);

  // Update corridor lines when data changes
  useEffect(() => {
    if (!mapRef.current || !initializedRef.current) return;
    updateLineColors(mapRef.current, props);
  }, [props.lineLoadings, props.trippedLines, props.selectedLine, props.neighborLines, props.loadingOverride, props.mode]);

  // Update feeder markers
  useEffect(() => {
    if (!mapRef.current || !initializedRef.current || props.mode === "grid-resilience") return;
    updateFeederMarkers(mapRef.current, props);
  }, [props.feederData, props.selectedFeeder, props.mode]);

  // Update demo feeder
  useEffect(() => {
    if (!mapRef.current || !initializedRef.current) return;
    const map = mapRef.current;
    if (map.getSource("demo-feeder")) {
      const source = map.getSource("demo-feeder") as GeoJSONSource;
      const data = buildDemoFeederSourceData(props.demoFeeder!);
      if (data) source.setData(data);
      else map.removeLayer("demo-feeder-layer"), map.removeSource("demo-feeder");
    } else if (props.demoFeeder) {
      addDemoFeederLayer(map, props.demoFeeder);
    }
  }, [props.demoFeeder]);

  const handleMapClick = useCallback((e: MapMouseEvent) => {
    const map = mapRef.current;
    if (!map) return;

    // Check both lines and markers for click detection - prioritize lines
    const features = map.queryRenderedFeatures(e.point, {
      layers: [
        "corridor-lines",
        "corridor-markers",
        "substation-click",  // Use the click layer, not the symbol layer
        "feeder-markers",
        "bus-markers",
        "demo-feeder-marker",
      ],
    });

    if (!features?.length) return;

    // Priority 1: Line features (both LineString and Point markers for lines)
    const lineFeature = features.find((f: GeoJSON.Feature) =>
      f.properties?.type === "line" && typeof f.properties.line_id === "number"
    );
    if (lineFeature) {
      props.onLineSelect(lineFeature.properties.line_id as number);
      return;
    }

    // Priority 2: Feeder markers
    const feederFeature = features.find((f: GeoJSON.Feature) =>
      f.properties?.type === "feeder" && typeof f.properties.feeder_id === "string"
    );
    if (feederFeature) {
      props.onFeederSelect(feederFeature.properties.feeder_id as string);
      return;
    }

    // Priority 3: Substation click area
    const substationFeature = features.find((f: GeoJSON.Feature) =>
      f.properties?.type === "substation" && typeof f.properties.name === "string"
    );
    if (substationFeature) {
      props.onSubstationSelect(substationFeature.properties.name as string);
      return;
    }

    // Priority 4: Bus markers
    const busFeature = features.find((f: GeoJSON.Feature) =>
      f.properties?.type === "bus" && typeof f.properties.bus_id === "number"
    );
    if (busFeature) {
      props.onBusSelect(busFeature.properties.bus_id as number);
      return;
    }
  }, []);

  return <div ref={containerRef} className="map-container" style={{ width: "100%", height: "500px" }} />;
}

function addCorridorLayers(map: Map, props: CorridorMapProps) {
  const sourceData = buildCorridorSourceData(props.sections);

  if (map.getSource("corridor")) {
    (map.getSource("corridor") as GeoJSONSource).setData(sourceData);
  } else {
    map.addSource("corridor", { type: "geojson", data: sourceData });

    // Line layer - wider lines for better visibility and click detection
    map.addLayer({
      id: "corridor-lines",
      type: "line",
      source: "corridor",
      filter: ["==", "$type", "LineString"],
      paint: {
        "line-width": [
          "case",
          ["==", ["get", "line_id"], ["literal", props.selectedLine ?? -1]],
          8,  // selected line - very thick
          5,  // normal lines - wider for better click detection
        ],
        "line-color": ["get", "color"],
        "line-dasharray": [
          "case",
          ["in", ["get", "line_id"], ["literal", props.trippedLines ?? []]],
          [6, 4],
          [1, 0],
        ],
      },
    });

    // Marker layer (for click detection) - larger markers
    map.addLayer({
      id: "corridor-markers",
      type: "circle",
      source: "corridor",
      filter: ["==", "$type", "Point"],
      paint: {
        "circle-radius": [
          "case",
          ["==", ["get", "line_id"], ["literal", props.selectedLine ?? -1]],
          16,  // selected
          12,  // normal - larger for better click detection
        ],
        "circle-color": ["get", "color"],
        "circle-opacity": 0.9,
        "circle-stroke-color": "#f8fafc",
        "circle-stroke-width": 1,
      },
    });
  }
}

function updateLineColors(map: Map, props: CorridorMapProps) {
  const source = map.getSource("corridor") as GeoJSONSource;
  if (!source) return;

  const data = source.serialize();
  data.data.features.forEach((feature: GeoJSON.Feature) => {
    const lineId = feature.properties?.line_id as number;
    if (typeof lineId !== "number") return;

    const loading = props.loadingOverride?.[lineId] ??
      props.lineLoadings.find(l => l.line_id === lineId)?.loading_pct ?? null;
    const isTripped = props.trippedLines?.includes(lineId) ?? false;
    const isSelected = props.selectedLine === lineId;
    const isNeighbor = props.neighborLines?.includes(lineId) ?? false;

    feature.properties!.color = getLineColor(loading, isTripped, isSelected, isNeighbor, props.mode);
  });

  source.setData(data.data);
}

function addSubstationLayer(map: Map) {
  const sourceData = buildSubstationSourceData();

  if (map.getSource("substations")) {
    (map.getSource("substations") as GeoJSONSource).setData(sourceData);
  } else {
    map.addSource("substations", { type: "geojson", data: sourceData });

    // Substation marker (symbol with text label)
    map.addLayer({
      id: "substation-markers",
      type: "symbol",
      source: "substations",
      layout: {
        "icon-image": "marker-15",
        "text-field": ["get", "name"],
        "text-font": ["Plus Jakarta Sans Bold"],
        "text-size": 11,
        "text-offset": [0, 1.4],
        "text-anchor": "bottom",
      },
      paint: {
        "text-color": "#e2e8f0",
        "text-halo-color": "#0b1220",
        "text-halo-width": 1,
      },
    });

    // Substation click area - distinct indigo color matching Streamlit
    map.addLayer({
      id: "substation-click",
      type: "circle",
      source: "substations",
      paint: {
        "circle-radius": 16,
        "circle-color": "#6366f1", // indigo - distinct from line colors
        "circle-stroke-color": "#f8fafc",
        "circle-stroke-width": 2,
        "circle-opacity": 0.9,
      },
    });
  }
}

function addFeederLayer(map: Map, props: CorridorMapProps) {
  const { features, lineCoords } = buildFeederSourceData(props.feederData!, props.selectedFeeder);

  if (map.getSource("feeders")) {
    (map.getSource("feeders") as GeoJSONSource).setData(features);
    if (lineCoords.length) {
      (map.getSource("feeder-lines") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: [{
          type: "Feature",
          geometry: { type: "LineString", coordinates: lineCoords },
          properties: {},
        }],
      });
    }
  } else {
    map.addSource("feeders", { type: "geojson", data: features });
    if (lineCoords.length) {
      map.addSource("feeder-lines", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [{
          type: "Feature",
          geometry: { type: "LineString", coordinates: lineCoords },
          properties: {},
        }] }
      });
    }

    // Feeder lines
    if (lineCoords.length) {
      map.addLayer({
        id: "feeder-lines",
        type: "line",
        source: "feeder-lines",
        paint: {
          "line-color": "rgba(148, 163, 184, 0.35)",
          "line-width": 1.2,
        },
      });
    }

    // Feeder markers
    map.addLayer({
      id: "feeder-markers",
      type: "circle",
      source: "feeders",
      paint: {
        "circle-radius": ["get", "size"],
        "circle-color": ["get", "color"],
        "circle-opacity": 0.9,
      },
    });

    // Feeder labels
    map.addLayer({
      id: "feeder-labels",
      type: "symbol",
      source: "feeders",
      layout: {
        "text-field": ["get", "feeder_id"],
        "text-font": ["Plus Jakarta Sans"],
        "text-size": 9,
        "text-offset": [0, 1.2],
        "text-anchor": "bottom",
      },
      paint: {
        "text-color": "#cbd5e1",
        "text-halo-color": "#0b1220",
        "text-halo-width": 1,
      },
    });
  }
}

function updateFeederMarkers(map: Map, props: CorridorMapProps) {
  const { features, lineCoords } = buildFeederSourceData(props.feederData!, props.selectedFeeder);

  const source = map.getSource("feeders") as GeoJSONSource;
  if (source) source.setData(features);

  if (lineCoords.length) {
    const lineSource = map.getSource("feeder-lines") as GeoJSONSource;
    if (lineSource) lineSource.setData({
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        geometry: { type: "LineString", coordinates: lineCoords },
        properties: {},
      }],
    });
  }
}

function addBusLayer(map: Map, props: CorridorMapProps) {
  const sourceData = buildBusSourceData(props.busKm || {}, props.affectedBuses || []);

  if (map.getSource("buses")) {
    (map.getSource("buses") as GeoJSONSource).setData(sourceData);
  } else {
    map.addSource("buses", { type: "geojson", data: sourceData });

    map.addLayer({
      id: "bus-markers",
      type: "circle",
      source: "buses",
      paint: {
        "circle-radius": [
          "case",
          ["get", "affected"],
          10,
          5,
        ],
        "circle-color": [
          "case",
          ["get", "affected"],
          "#fb7185",
          "#64748b",
        ],
      },
    });
  }
}

function addDemoFeederLayer(map: Map, feederId: string) {
  const data = buildDemoFeederSourceData(feederId);
  if (!data) return;

  if (map.getSource("demo-feeder")) {
    (map.getSource("demo-feeder") as GeoJSONSource).setData(data);
  } else {
    map.addSource("demo-feeder", { type: "geojson", data });

    map.addLayer({
      id: "demo-feeder-layer",
      type: "symbol",
      source: "demo-feeder",
      layout: {
        "icon-image": "marker-15",
        "text-field": ["concat", "SYNTHETIC · ", ["get", "feeder_id"]],
        "text-font": ["Plus Jakarta Sans"],
        "text-size": 10,
        "text-offset": [0, 1.2],
        "text-anchor": "bottom",
      },
      paint: {
        "text-color": "#c4b5fd",
        "text-halo-color": "#0b1220",
        "text-halo-width": 1,
      },
    });

    map.addLayer({
      id: "demo-feeder-marker",
      type: "circle",
      source: "demo-feeder",
      paint: {
        "circle-radius": 16,
        "circle-color": "#8b5cf6",
      },
    });
  }
}