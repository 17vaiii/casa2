import React, { useEffect, useMemo, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  CORRIDOR_COORDS_LATLON,
  CORRIDOR_LINES,
  SUBSTATION_KM,
  SUBSTATION_ORDER,
} from '../../constants/topology';

export interface FeederMapMarker {
  id: string;
  label: string;
  lat: number;
  lon: number;
  zScore: number;
  flagged: boolean;
}

interface CorridorMapProps {
  lineLoading?: Record<number, number>;
  trippedLines?: Set<number>;
  selectedSection?: number;
  selectedCircuit?: 'A' | 'B' | 'A+B' | 'none';
  feederMarkers?: FeederMapMarker[];
  onSelectLine?: (sectionIdx: number, circuit: 'A' | 'B') => void;
  onSelectSubstation?: (substationId: string) => void;
  height?: number | string;
}

type LineStatus = 'normal' | 'elevated' | 'critical' | 'tripped';

function getLineStatus(loadingPct: number, isTripped: boolean): LineStatus {
  if (isTripped) return 'tripped';
  if (loadingPct >= 95) return 'critical';
  if (loadingPct >= 70) return 'elevated';
  return 'normal';
}

export const CorridorMap: React.FC<CorridorMapProps> = ({
  lineLoading = {},
  trippedLines = new Set<number>(),
  selectedSection,
  selectedCircuit = 'none',
  feederMarkers = [],
  onSelectLine,
  onSelectSubstation,
  height = 460,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onSelectLineRef = useRef(onSelectLine);
  const onSelectSubRef = useRef(onSelectSubstation);
  onSelectLineRef.current = onSelectLine;
  onSelectSubRef.current = onSelectSubstation;

  const linesGeoJson = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: CORRIDOR_LINES.map((line) => {
        const loading = lineLoading[line.lineIdx] ?? 42;
        const tripped = trippedLines.has(line.lineIdx);
        const status = getLineStatus(loading, tripped);
        const isSelected =
          selectedSection === line.sectionIdx &&
          (selectedCircuit === 'A+B' || selectedCircuit === line.circuit);

        return {
          type: 'Feature' as const,
          id: line.lineIdx,
          properties: {
            lineIdx: line.lineIdx,
            sectionIdx: line.sectionIdx,
            sectionLabel: line.sectionLabel,
            circuit: line.circuit,
            loadingPct: Math.round(loading * 10) / 10,
            status,
            isSelected,
            kmRange: `${Math.round(line.kmStart)}–${Math.round(line.kmEnd)} km`,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: line.coords,
          },
        };
      }),
    };
  }, [lineLoading, trippedLines, selectedSection, selectedCircuit]);

  const substationsGeoJson = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: SUBSTATION_ORDER.map((id) => {
        const [lat, lon] = CORRIDOR_COORDS_LATLON[id];
        return {
          type: 'Feature' as const,
          properties: { id, km: SUBSTATION_KM[id] },
          geometry: { type: 'Point' as const, coordinates: [lon, lat] },
        };
      }),
    };
  }, []);

  const feedersGeoJson = useMemo(() => {
    return {
      type: 'FeatureCollection' as const,
      features: feederMarkers.map((f) => ({
        type: 'Feature' as const,
        properties: {
          id: f.id,
          label: f.label,
          zScore: f.zScore,
          flagged: f.flagged,
        },
        geometry: { type: 'Point' as const, coordinates: [f.lon, f.lat] },
      })),
    };
  }, [feederMarkers]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap contributors',
          },
        },
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: { 'background-color': '#060b13' },
          },
          {
            id: 'osm-dark',
            type: 'raster',
            source: 'osm',
            paint: {
              'raster-opacity': 0.25,
              'raster-saturation': -0.88,
              'raster-brightness-max': 0.4,
              'raster-contrast': 0.25,
            },
          },
        ],
      },
      center: [76.22, 13.58],
      zoom: 7.35,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
    });

    map.on('load', () => {
      map.addSource('corridor-lines', { type: 'geojson', data: linesGeoJson });
      map.addSource('substations', { type: 'geojson', data: substationsGeoJson });
      map.addSource('feeder-leads', { type: 'geojson', data: feedersGeoJson });

      map.addLayer({
        id: 'corridor-selected-halo',
        type: 'line',
        source: 'corridor-lines',
        filter: ['==', ['get', 'isSelected'], true],
        paint: {
          'line-color': '#38bdf8',
          'line-width': 10,
          'line-opacity': 0.45,
        },
      });

      map.addLayer({
        id: 'corridor-lines-layer',
        type: 'line',
        source: 'corridor-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': ['case', ['==', ['get', 'isSelected'], true], 4.5, 3],
          'line-color': [
            'match',
            ['get', 'status'],
            'tripped',
            '#334155',
            'critical',
            '#fb7185',
            'elevated',
            '#f59e0b',
            '#10b981',
          ],
          'line-dasharray': [
            'case',
            ['==', ['get', 'status'], 'tripped'],
            ['literal', [2, 2]],
            ['literal', [1, 0]],
          ],
        },
      });

      map.addLayer({
        id: 'feeder-leads-layer',
        type: 'circle',
        source: 'feeder-leads',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'flagged'], true], 7, 5],
          'circle-color': ['case', ['==', ['get', 'flagged'], true], '#fb7185', '#a78bfa'],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#060b13',
        },
      });

      map.addLayer({
        id: 'substations-box',
        type: 'circle',
        source: 'substations',
        paint: {
          'circle-radius': 7,
          'circle-color': '#0b1220',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#38bdf8',
        },
      });

      map.addLayer({
        id: 'substations-labels',
        type: 'symbol',
        source: 'substations',
        layout: {
          'text-field': ['concat', '■ ', ['get', 'id'], ' (', ['to-string', ['get', 'km']], ' km)'],
          'text-size': 11,
          'text-offset': [0, 1.35],
          'text-anchor': 'top',
        },
        paint: {
          'text-color': '#f8fafc',
          'text-halo-color': '#060b13',
          'text-halo-width': 1.5,
        },
      });

      map.on('mousemove', 'corridor-lines-layer', (e: maplibregl.MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = 'pointer';
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as Record<string, unknown>;
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="background:#0b1220;color:#f8fafc;padding:7px 10px;border:1px solid rgba(56,189,248,0.4);border-radius:8px;font-family:'JetBrains Mono',monospace;font-size:12px;">
              <strong>${p.sectionLabel} · Circuit ${p.circuit}</strong> (line_${p.lineIdx})<br/>
              Span: ${p.kmRange}<br/>
              Status: <span style="text-transform:uppercase">${p.status}</span> (${p.loadingPct}%)
            </div>`
          )
          .addTo(map);
      });

      map.on('mouseleave', 'corridor-lines-layer', () => {
        map.getCanvas().style.cursor = '';
        popup.remove();
      });

      map.on('mousemove', 'feeder-leads-layer', (e: maplibregl.MapLayerMouseEvent) => {
        map.getCanvas().style.cursor = 'pointer';
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as Record<string, unknown>;
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="background:#0b1220;color:#f8fafc;padding:7px 10px;border:1px solid rgba(251,113,133,0.45);border-radius:8px;font-family:'JetBrains Mono',monospace;font-size:12px;">
              <strong>${p.label}</strong><br/>
              Residual Z: ${Number(p.zScore).toFixed(2)}σ · ${p.flagged ? 'FLAGGED' : 'NORMAL'}
            </div>`
          )
          .addTo(map);
      });

      map.on('mouseleave', 'feeder-leads-layer', () => {
        map.getCanvas().style.cursor = '';
        popup.remove();
      });

      map.on('click', 'corridor-lines-layer', (e: maplibregl.MapLayerMouseEvent) => {
        const p = e.features?.[0]?.properties;
        if (!p || !onSelectLineRef.current) return;
        onSelectLineRef.current(Number(p.sectionIdx), p.circuit as 'A' | 'B');
      });

      map.on('click', 'substations-box', (e: maplibregl.MapLayerMouseEvent) => {
        const p = e.features?.[0]?.properties;
        if (p && onSelectSubRef.current) {
          onSelectSubRef.current(String(p.id));
        }
      });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    (map.getSource('corridor-lines') as maplibregl.GeoJSONSource | undefined)?.setData(linesGeoJson);
  }, [linesGeoJson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    (map.getSource('feeder-leads') as maplibregl.GeoJSONSource | undefined)?.setData(feedersGeoJson);
  }, [feedersGeoJson]);

  return (
    <div
      style={{
        position: 'relative',
        height,
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid var(--border-accent)',
        background: '#060b13',
      }}
    >
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <div
        className="cg-mono flex flex-wrap items-center gap-3 px-3 py-1.5 text-xs"
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          borderRadius: 8,
          background: 'rgba(8, 15, 26, 0.92)',
          border: '1px solid var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <span><span style={{ color: '#10b981' }}>●</span> &lt;70%</span>
        <span><span style={{ color: '#f59e0b' }}>●</span> 70–95%</span>
        <span><span style={{ color: '#fb7185' }}>●</span> ≥95%</span>
        <span><span style={{ color: '#64748b' }}>╌</span> Tripped</span>
        <span style={{ color: 'var(--accent-cyan)' }}>■ Substation</span>
        {feederMarkers.length > 0 && (
          <span style={{ color: 'var(--accent-rose)' }}>● Feeder Lead</span>
        )}
      </div>
    </div>
  );
};
