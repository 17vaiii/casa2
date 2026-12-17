import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { scoreTheftRisk, verifyRecommendation } from "@api/client";
import { type Season } from "@api/types";
import { useCorridorSections, useGridSimulation, useGridSnapshots } from "@hooks/useGridSimulation";
import { useFeederBalanceData, useMitigationResultsData } from "@hooks/useStaticData";
import { buildSyntheticReadings } from "@hooks/useTheftScoring";
import { StressComparison } from "./StressComparison";

type TabId = "overview" | "timeline" | "mitigation" | "evidence" | "screening";
type MapLayer = "resilience" | "loss" | "combined";
type CircuitChoice = "A" | "B" | "AB";

interface CorridorEdge {
  svgId: string;
  lineIdx: number;
  label: string;
  section: string;
  defaultPct: number;
  pathD: string;
  labelX: number;
  labelY: number;
}

const CORRIDOR_EDGES: CorridorEdge[] = [
  { svgId: "L-104", lineIdx: 0, label: "L-104", section: "Sharavathi–Shivamogga · Ckt A", defaultPct: 104.2, pathD: "M 110 155 Q 190 120 270 155", labelX: 190, labelY: 122 },
  { svgId: "L-105", lineIdx: 1, label: "L-105", section: "Sharavathi–Shivamogga · Ckt B", defaultPct: 88.4, pathD: "M 110 175 Q 190 210 270 175", labelX: 190, labelY: 214 },
  { svgId: "L-201", lineIdx: 2, label: "L-201", section: "Shivamogga–Sira · Ckt A", defaultPct: 97.1, pathD: "M 270 155 L 450 140", labelX: 360, labelY: 132 },
  { svgId: "L-202", lineIdx: 3, label: "L-202", section: "Shivamogga–Sira · Ckt B", defaultPct: 81.5, pathD: "M 270 175 L 450 160", labelX: 360, labelY: 188 },
  { svgId: "L-208", lineIdx: 4, label: "L-208", section: "Sira–Nelamangala · Ckt A", defaultPct: 86.7, pathD: "M 450 140 L 620 155", labelX: 535, labelY: 132 },
  { svgId: "L-209", lineIdx: 5, label: "L-209", section: "Sira–Nelamangala · Ckt B", defaultPct: 62.0, pathD: "M 450 160 L 620 175", labelX: 535, labelY: 188 },
  { svgId: "L-312", lineIdx: 6, label: "L-312", section: "Nelamangala–Peenya · Ckt A", defaultPct: 64.8, pathD: "M 620 155 L 775 155", labelX: 698, labelY: 140 },
  { svgId: "L-313", lineIdx: 7, label: "L-313", section: "Nelamangala–Peenya · Ckt B", defaultPct: 0, pathD: "M 620 175 L 775 175", labelX: 698, labelY: 196 },
];

function strokeForLoading(pct: number | undefined, tripped: boolean): { color: string; status: string } {
  if (tripped) return { color: "#F87171", status: "Tripped" };
  if (pct === undefined || pct <= 0) return { color: "#64748B", status: "Unavailable" };
  if (pct >= 95) return { color: "#F87171", status: "Critical" };
  if (pct >= 70) return { color: "#F59E0B", status: "High Load" };
  return { color: "#10B981", status: "Normal" };
}

export function SimulationControlCenter() {
  const [params] = useSearchParams();
  const initialLine = params.get("line");

  const [season, setSeason] = useState<Season>("monsoon");
  const [sectionIdx, setSectionIdx] = useState<number>(0);
  const [circuit, setCircuit] = useState<CircuitChoice>("A");
  const [tieLoss, setTieLoss] = useState<boolean>(false);
  const [theftAware, setTheftAware] = useState<boolean>(true);
  const [intensity, setIntensity] = useState<number>(3);
  const [dirty, setDirty] = useState<boolean>(false);

  const [mapLayer, setMapLayer] = useState<MapLayer>("resilience");
  const [showWeather, setShowWeather] = useState<boolean>(false);
  const [showEstPath, setShowEstPath] = useState<boolean>(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [selectedAssetId, setSelectedAssetId] = useState<string>(
    initialLine && /^\d+$/.test(initialLine) ? `Line ${initialLine}` : "L-208"
  );
  const [selectedLineIdx, setSelectedLineIdx] = useState<number | null>(
    initialLine && /^\d+$/.test(initialLine) ? Number(initialLine) : 4
  );

  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [showCompare, setShowCompare] = useState<boolean>(false);
  const [previewMitigation, setPreviewMitigation] = useState<boolean>(false);
  const [replaying, setReplaying] = useState<boolean>(false);

  const [auditDrawerOpen, setAuditDrawerOpen] = useState<boolean>(false);
  const [auditMessage, setAuditMessage] = useState<string | null>(null);
  const [copiedAudit, setCopiedAudit] = useState<boolean>(false);

  const [labModalOpen, setLabModalOpen] = useState<boolean>(false);
  const [labSubstation, setLabSubstation] = useState<string>("Peenya");
  const [labFeeder, setLabFeeder] = useState<string>("FDR-PNY-04");
  const [labPattern, setLabPattern] = useState<string>("step_bypass");
  const [labIntensity, setLabIntensity] = useState<number>(1.4);
  const [labDuration, setLabDuration] = useState<number>(14);
  const [labAffected, setLabAffected] = useState<number>(4);

  const [telemetryDrawerOpen, setTelemetryDrawerOpen] = useState<boolean>(false);
  const [wlSeason, setWlSeason] = useState<string>("all");
  const [wlClass, setWlClass] = useState<string>("all");

  const sections = useCorridorSections();
  const feeders = useFeederBalanceData();
  const snapshots = useGridSnapshots();
  const sim = useGridSimulation();

  const graph = snapshots.data?.[season]?.[theftAware ? intensity : 0] ?? snapshots.data?.[season]?.[0];
  const result = sim.result;
  const steps = result?.before.trip_sequence ?? [];

  const auditMutation = useMutation({
    mutationFn: async (outcome: "Approved for Dispatch" | "Rejected") => {
      if (!result?.audit_id) {
        return { local: true, outcome };
      }
      await verifyRecommendation(result.audit_id, {
        verified: outcome === "Approved for Dispatch",
        outcome,
        details: { season, sectionIdx, circuit },
      });
      return { local: false, outcome, auditId: result.audit_id };
    },
    onSuccess: (res) => {
      if (res.local) {
        setAuditMessage(`Recorded "${res.outcome}" locally (run simulation to persist to backend audit log).`);
      } else {
        setAuditMessage(`Persisted "${res.outcome}" via POST /api/audit/recommendations/${res.auditId}/verification`);
      }
    },
  });

  const labMutation = useMutation({
    mutationFn: () => {
      const theftType = labPattern === "night_drift" ? "night_tapping" : "meter_bypass";
      const payload = buildSyntheticReadings({
        feederId: labFeeder,
        theftType,
        intensity: labIntensity,
        duration: labDuration,
        affected: labAffected,
        startDay: 7,
        startDate: "2025-04-01",
      });
      return scoreTheftRisk({ ...payload, top_k: 5 });
    },
  });

  // Playback timer for trip timeline
  useEffect(() => {
    if (!replaying || steps.length === 0) return;
    const timer = window.setInterval(() => {
      sim.setTimelineEvent((prev) => (prev + 1) % steps.length);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [replaying, steps.length, sim]);

  const activeSection = sections[sectionIdx];
  const chosenLines = useMemo(() => {
    if (tieLoss || !activeSection) return [];
    if (circuit === "A") return [activeSection.line_a];
    if (circuit === "B") return [activeSection.line_b];
    return [activeSection.line_a, activeSection.line_b];
  }, [tieLoss, activeSection, circuit]);

  function handleRunSimulation() {
    setDirty(false);
    setPreviewMitigation(false);
    setReplaying(false);
    sim.runSimulation(
      { season, lines: chosenLines, tie_loss: tieLoss, theft_aware: theftAware, intensity },
      graph
    );
  }

  function handleCompareHiddenLoad() {
    setActiveTab("overview");
    setShowCompare(true);
    sim.comparison.mutate({ season, lines: chosenLines, tie_loss: tieLoss, intensity });
  }

  function handleResetScenario() {
    setSeason("monsoon");
    setSectionIdx(0);
    setCircuit("A");
    setTieLoss(false);
    setTheftAware(true);
    setIntensity(3);
    setDirty(false);
    setShowCompare(false);
    setPreviewMitigation(false);
    setReplaying(false);
    sim.resetScenario();
  }

  const trippedSet = useMemo(() => {
    const activeSteps = replaying ? steps.slice(0, sim.timelineEvent + 1) : steps;
    return new Set(activeSteps.map((s) => s.line ?? s.line_idx ?? -1).filter((idx) => idx >= 0));
  }, [replaying, steps, sim.timelineEvent]);

  const overrideLoadingMap = useMemo(() => {
    if (!result || previewMitigation) return new Map<number, number>();
    return new Map(result.before.critical_lines.map((c) => [c.line, c.loading_pct]));
  }, [result, previewMitigation]);

  const selectedEdge = CORRIDOR_EDGES.find((e) => e.svgId === selectedAssetId || e.lineIdx === selectedLineIdx);
  const selectedLoading =
    selectedLineIdx !== null
      ? overrideLoadingMap.get(selectedLineIdx) ??
        graph?.pre_line_loading_pct?.[selectedLineIdx] ??
        selectedEdge?.defaultPct
      : undefined;
  const selectedTripped = selectedLineIdx !== null && trippedSet.has(selectedLineIdx);
  const selectedStatus = strokeForLoading(selectedLoading, selectedTripped);

  const topFeeder = feeders?.[0];

  const runStatusLabel = sim.isLoading
    ? "Running..."
    : sim.error
    ? "Error"
    : dirty
    ? "Settings Changed"
    : result
    ? "Completed"
    : "Ready";

  const runStatusClasses = sim.error
    ? "border-status-critical text-status-critical"
    : dirty || sim.isLoading
    ? "border-status-high text-status-high"
    : "border-status-normal text-status-normal";

  const study = useMitigationResultsData();
  const weakLinkRows = (study ?? [])
    .filter(r => !r.tie_loss && (wlSeason === "all" || r.season === wlSeason)
      && (wlClass === "all" || wlClass === "N-" + r.k))
    .sort((a, b) => b.before_lost_mw - a.before_lost_mw)
    .slice(0, 10)
    .map((r, i) => ({
      rank: "#" + (i + 1), elements: r.event, season: r.season, cls: "N-" + r.k,
      loss: r.before_lost_mw.toFixed(1) + " MW", source: "AC baseline",
      lineIdx: r.lines[0], asset: CORRIDOR_EDGES.find(edge => edge.lineIdx === r.lines[0])?.svgId ?? "Line " + r.lines[0],
    }));

  if (params.get("mode") === "stress") return <StressComparison />;

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Scenario Context & Action Strip */}
      <section
        aria-label="Scenario configuration bar"
        className="bg-dark-surface-container border-b border-dark-outline-variant px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="font-label text-label-sm text-dark-outline">Season:</span>
            <select
              id="season-select"
              aria-label="Season preset"
              value={season}
              onChange={(e) => {
                setSeason(e.target.value as Season);
                setDirty(true);
              }}
              className="bg-dark-surface-container-high border border-dark-outline-variant rounded px-2.5 py-1 font-label text-label-md text-dark-on-surface focus:ring-dark-primary focus:border-dark-primary"
            >
              <option value="monsoon">Monsoon</option>
              <option value="post_monsoon">Post-monsoon</option>
              <option value="summer">Summer</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-4 px-2.5 py-1 rounded bg-dark-surface-container-low border border-dark-outline-variant">
            <div className="flex items-center gap-1.5">
              <span className="font-label text-label-sm text-dark-outline">Modeled Hydro:</span>
              <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                {graph?.hydro_mw?.toFixed(1) ?? "—"} MW
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-label text-label-sm text-dark-outline">Demand:</span>
              <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                {graph?.demand_mw?.toFixed(1) ?? "—"} MW
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-label text-label-sm text-dark-outline">State-Grid Import:</span>
              <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                {graph?.tie_mw?.toFixed(1) ?? "—"} MW
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setTheftAware(!theftAware);
                setDirty(true);
              }}
              className="flex items-center gap-1.5 hover:opacity-80"
              title="Toggle theft-aware mode"
            >
              <span className="font-label text-label-sm text-dark-outline">Theft-Aware:</span>
              <span className={`font-mono text-mono-md tabular-nums ${theftAware ? "text-dark-tertiary" : "text-dark-outline"}`}>
                {theftAware ? `ON (${intensity}×)` : "OFF"}
              </span>
            </button>
          </div>

          <span
            role="status"
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-dark-surface-container-high border font-label text-label-sm ${runStatusClasses}`}
          >
            <span className="material-symbols-outlined text-body-sm" aria-hidden="true">
              {sim.error ? "error" : dirty || sim.isLoading ? "sync" : "check_circle"}
            </span>
            <span>{runStatusLabel}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sim.isLoading}
            onClick={handleRunSimulation}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-dark-primary text-dark-on-primary font-label text-label-lg hover:bg-dark-primary-container hover:text-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary transition-colors duration-state-change disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">play_arrow</span>
            <span>{sim.isLoading ? "Running..." : "Run Simulation"}</span>
          </button>
          <Link to="/simulate?mode=stress" className="inline-flex items-center gap-2 rounded border border-dark-primary px-3 py-1.5 text-dark-primary font-label text-label-md hover:bg-dark-surface-bright">
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">compare_arrows</span>
            Live stress comparison · 350.33 MW demo
          </Link>
          <button
            type="button"
            disabled={sim.comparison.isPending}
            onClick={handleCompareHiddenLoad}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-dark-surface-container-high text-dark-primary border border-dark-outline-variant font-label text-label-md hover:bg-dark-surface-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">compare_arrows</span>
            <span>Compare demand assumptions</span>
          </button>
          <button
            type="button"
            onClick={handleResetScenario}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant font-label text-label-md hover:bg-dark-surface-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
          >
            <span>Reset Scenario</span>
          </button>
          <button
            type="button"
            onClick={() => setLabModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-dark-surface-container-low text-dark-secondary border border-dark-outline-variant font-label text-label-md hover:bg-dark-surface-container-high focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">science</span>
            <span>Synthetic Injection Lab</span>
          </button>
        </div>
      </section>

      {/* Workspace Grid: Map (2/3) + Right Dock (1/3) */}
      <div className="flex-1 flex flex-col p-4 gap-4 min-w-0">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          {/* Center Corridor Map */}
          <section
            id="map-panel"
            aria-label="Sharavathi-Bengaluru corridor map"
            className="xl:col-span-8 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col overflow-hidden"
          >
            {/* Map Toolbar */}
            <div className="px-3 py-2 bg-dark-surface-container-low border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Map layers">
                {(
                  [
                    ["resilience", "Grid Resilience"],
                    ["loss", "Loss & Theft"],
                    ["combined", "Combined"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMapLayer(key)}
                    className={
                      mapLayer === key
                        ? "px-2.5 py-1 rounded font-label text-label-md bg-dark-surface-container-high text-dark-primary border border-dark-primary/40"
                        : "px-2.5 py-1 rounded font-label text-label-md text-dark-on-surface-variant hover:bg-dark-surface-container"
                    }
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowWeather(!showWeather)}
                  className={`px-2.5 py-1 rounded font-label text-label-sm border ${
                    showWeather
                      ? "bg-dark-surface-container-high text-dark-primary border-dark-primary/40"
                      : "bg-dark-surface-container text-dark-on-surface-variant border-dark-outline-variant hover:text-dark-on-surface"
                  }`}
                >
                  Weather (Demo)
                </button>
                <button
                  type="button"
                  onClick={() => setTelemetryDrawerOpen(true)}
                  className="px-2.5 py-1 rounded font-label text-label-sm bg-dark-surface-container text-dark-tertiary border border-dark-outline-variant hover:bg-dark-surface-container-high"
                >
                  Telemetry Replay (2)
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab("screening")}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant font-label text-label-sm hover:bg-dark-surface-bright"
                >
                  <span className="material-symbols-outlined text-body-sm" aria-hidden="true">list</span>
                  <span>Asset List ({sections.length || 38})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(1.8, z * 1.15))}
                  aria-label="Zoom in map"
                  className="inline-flex items-center justify-center w-7 h-7 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant hover:bg-dark-surface-bright"
                >
                  <span className="material-symbols-outlined text-body-sm" aria-hidden="true">add</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(0.7, z * 0.87))}
                  aria-label="Zoom out map"
                  className="inline-flex items-center justify-center w-7 h-7 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant hover:bg-dark-surface-bright"
                >
                  <span className="material-symbols-outlined text-body-sm" aria-hidden="true">remove</span>
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel(1)}
                  aria-label="Fit corridor"
                  className="inline-flex items-center justify-center w-7 h-7 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant hover:bg-dark-surface-bright"
                >
                  <span className="material-symbols-outlined text-body-sm" aria-hidden="true">fit_screen</span>
                </button>
              </div>
            </div>

            {/* Interactive Corridor Schematic SVG */}
            <div className="relative bg-dark-surface-container-lowest min-h-[340px] flex-1 flex items-center justify-center overflow-hidden p-3">
              <div className="absolute top-3 left-3 z-10 px-2 py-1 rounded bg-dark-surface-container/90 border border-dark-outline-variant font-mono text-mono-sm text-dark-on-surface-variant">
                Modeled Corridor · {sections.length || 38} Sections (A/B Circuits) · Approx. Schematic
              </div>

              <svg
                id="corridor-svg"
                viewBox="0 0 880 340"
                style={{ transform: `scale(${zoomLevel})` }}
                className="w-full h-auto max-h-[360px] transition-transform duration-surface-enter"
                role="img"
                aria-label="Sharavathi to Bengaluru modeled transmission corridor"
              >
                <defs>
                  <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#171F33" strokeWidth="1" />
                  </pattern>
                </defs>
                <rect width="880" height="340" fill="url(#grid)" />

                <rect x="24" y="28" width="160" height="284" rx="8" fill="none" stroke="#2D3449" strokeDasharray="4 4" />
                <text x="36" y="48" fill="#879298" fontSize="11" fontFamily="IBM Plex Mono">SHARAVATHI HYDRO</text>
                <rect x="690" y="28" width="166" height="284" rx="8" fill="none" stroke="#2D3449" strokeDasharray="4 4" />
                <text x="702" y="48" fill="#879298" fontSize="11" fontFamily="IBM Plex Mono">BENGALURU METRO</text>

                {CORRIDOR_EDGES.map((edge) => {
                  const pct =
                    overrideLoadingMap.get(edge.lineIdx) ??
                    graph?.pre_line_loading_pct?.[edge.lineIdx] ??
                    (edge.defaultPct > 0 ? edge.defaultPct : undefined);
                  const isTripped = trippedSet.has(edge.lineIdx);
                  const { color } = strokeForLoading(pct, isTripped);
                  const isSelected = selectedAssetId === edge.svgId || selectedLineIdx === edge.lineIdx;
                  return (
                    <g
                      key={edge.svgId}
                      className="cursor-pointer"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedAssetId(edge.svgId);
                        setSelectedLineIdx(edge.lineIdx);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          setSelectedAssetId(edge.svgId);
                          setSelectedLineIdx(edge.lineIdx);
                        }
                      }}
                    >
                      <path
                        d={edge.pathD}
                        fill="none"
                        stroke={isSelected ? "#22D3EE" : color}
                        strokeWidth={isSelected ? 4.5 : isTripped ? 4 : 3}
                        strokeDasharray={isTripped ? "8 6" : undefined}
                      />
                      <text
                        x={edge.labelX}
                        y={edge.labelY}
                        textAnchor="middle"
                        fill={isSelected ? "#6CD3F7" : color}
                        fontSize="11"
                        fontFamily="IBM Plex Mono"
                      >
                        {edge.label} ({pct !== undefined ? `${pct.toFixed(1)}%` : "Unavail."})
                      </text>
                    </g>
                  );
                })}

                {/* State-Grid Tie Import */}
                <g
                  className="cursor-pointer"
                  tabIndex={0}
                  onClick={() => {
                    setSelectedAssetId("TIE-SIRA");
                    setSelectedLineIdx(null);
                  }}
                >
                  <path d="M 450 48 L 450 135" fill="none" stroke="#A8CCDB" strokeWidth="2.5" strokeDasharray="3 3" />
                  <rect x="385" y="24" width="130" height="24" rx="4" fill="#171F33" stroke="#3E484D" />
                  <text x="450" y="40" textAnchor="middle" fill="#A8CCDB" fontSize="11" fontFamily="IBM Plex Mono">
                    TIE IMPORT {season === "summer" ? "200" : "320"} MW
                  </text>
                </g>

                {/* Substations / Buses */}
                {[
                  { id: "SUB-SHV", cx: 110, cy: 165, ty: 200, stroke: "#6CD3F7", name: "Sharavathi" },
                  { id: "SUB-SMG", cx: 270, cy: 165, ty: 200, stroke: "#F59E0B", name: "Shivamogga" },
                  { id: "SUB-SIRA", cx: 450, cy: 150, ty: 185, stroke: "#6CD3F7", name: "Sira / K.B. Cross" },
                  { id: "SUB-NLM", cx: 620, cy: 165, ty: 200, stroke: "#10B981", name: "Nelamangala" },
                  { id: "SUB-PNY", cx: 775, cy: 165, ty: 200, stroke: "#F59E0B", name: "Peenya" },
                ].map((sub) => (
                  <g
                    key={sub.id}
                    className="cursor-pointer"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedAssetId(sub.id);
                      setSelectedLineIdx(null);
                    }}
                  >
                    <circle cx={sub.cx} cy={sub.cy} r="14" fill="#171F33" stroke={sub.stroke} strokeWidth="2.5" />
                    <text x={sub.cx} y={sub.ty} textAnchor="middle" fill="#DAE2FD" fontSize="12" fontWeight="600" fontFamily="Inter">
                      {sub.name}
                    </text>
                  </g>
                ))}

                {/* Loss & Theft Overlay */}
                {(mapLayer === "loss" || mapLayer === "combined") && (
                  <g>
                    <rect x="235" y="218" width="94" height="22" rx="4" fill="#222A3D" stroke="#F59E0B" />
                    <text x="282" y="233" textAnchor="middle" fill="#FFB873" fontSize="10" fontFamily="IBM Plex Mono">
                      Z: +2.8 · 11.2%
                    </text>
                    <rect x="720" y="218" width="106" height="22" rx="4" fill="#93000A" stroke="#F87171" />
                    <text x="773" y="233" textAnchor="middle" fill="#FFDAD6" fontSize="10" fontFamily="IBM Plex Mono">
                      Z: +4.1 · 18.4%
                    </text>
                  </g>
                )}

                {/* Estimated GNN Cascade Path */}
                {showEstPath && (
                  <g>
                    <path
                      d="M 110 142 Q 190 105 270 142 L 450 128 L 620 142"
                      fill="none"
                      stroke="#A78BFA"
                      strokeWidth="3"
                      strokeDasharray="2 5"
                    />
                    <rect x="330" y="96" width="210" height="20" rx="4" fill="#171F33" stroke="#A78BFA" />
                    <text x="435" y="110" textAnchor="middle" fill="#A78BFA" fontSize="10" fontFamily="IBM Plex Mono">
                      Est. GNN Path: L-104 → L-201 → L-208
                    </text>
                  </g>
                )}

                {/* Weather Layer */}
                {showWeather && (
                  <g>
                    <ellipse
                      cx="210"
                      cy="155"
                      rx="95"
                      ry="62"
                      fill="#22D3EE"
                      fillOpacity="0.08"
                      stroke="#22D3EE"
                      strokeDasharray="4 3"
                    />
                    <text x="210" y="246" textAnchor="middle" fill="#6CD3F7" fontSize="10" fontFamily="IBM Plex Mono">
                      Weather Demo: Western Ghats Gusts (High · 03:30Z)
                    </text>
                  </g>
                )}
              </svg>
            </div>

            {/* Map Legend */}
            <div className="px-3 py-2 bg-dark-surface-container-low border-t border-dark-outline-variant flex flex-wrap items-center justify-between gap-3 text-label-sm font-label text-dark-on-surface-variant">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-status-normal inline-block" />Normal (&lt;70%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-status-high inline-block" />High (70%–&lt;95%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-status-critical inline-block" />Critical (≥95%)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 border-t-2 border-dashed border-status-critical inline-block" />Tripped
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-status-unavailable inline-block" />Unavailable
                </span>
              </div>
              <span className="font-mono text-mono-sm text-dark-outline">Display bands · Click circuit to inspect</span>
            </div>
          </section>

          {/* Right Dock */}
          <aside
            id="right-dock"
            aria-label="Asset inspection and contingency setup"
            className="xl:col-span-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col divide-y divide-dark-outline-variant"
          >
            {/* Selected Asset Panel */}
            <div className="p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-sm text-dark-on-surface">Selected Asset</h2>
                <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-primary font-mono text-mono-sm">
                  {selectedAssetId}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-body-sm">
                <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                  <span className="block text-label-sm text-dark-outline">Section / Circuit</span>
                  <span className="font-mono text-mono-md text-dark-on-surface">
                    {selectedEdge ? selectedEdge.section : `${selectedAssetId} · Substation Bus`}
                  </span>
                </div>
                <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                  <span className="block text-label-sm text-dark-outline">Loading / Status</span>
                  <span className="font-mono text-mono-md text-status-high tabular-nums">
                    {selectedLoading !== undefined ? `${selectedLoading.toFixed(1)}% · ${selectedStatus.status}` : selectedStatus.status}
                  </span>
                </div>
              </div>
              <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex items-center justify-between gap-2">
                <div>
                  <span className="block text-label-sm text-dark-outline">Feeder Anomaly Summary</span>
                  <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                    {topFeeder
                      ? `${topFeeder.node_id} · Change ${topFeeder.change_pct.toFixed(1)}% (Z: ${topFeeder.z.toFixed(1)})`
                      : "FDR-PNY-04 · Residual 18.4% (Z: +4.1)"}
                  </span>
                </div>
                <Link to="/loss-theft" className="text-label-md text-dark-primary hover:underline shrink-0">
                  Analytics →
                </Link>
              </div>
            </div>

            {/* Contingency Setup */}
            <div className="p-3.5 flex flex-col gap-3">
              <h2 className="font-title text-title-sm text-dark-on-surface">Contingency Setup</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-dark-on-surface-variant">Modeled Section</span>
                  <select
                    value={sectionIdx}
                    onChange={(e) => {
                      setSectionIdx(Number(e.target.value));
                      setDirty(true);
                    }}
                    className="bg-dark-surface-container-high border border-dark-outline-variant rounded px-2.5 py-1.5 font-label text-label-md text-dark-on-surface"
                  >
                    {sections.length > 0 ? (
                      sections.map((sec, i) => (
                        <option key={sec.section} value={i}>
                          Sec {String(sec.section).padStart(2, "0")} · Lines {sec.line_a} / {sec.line_b}
                        </option>
                      ))
                    ) : (
                      <option value={0}>Sec 00 · Sharavathi – Shivamogga</option>
                    )}
                  </select>
                </label>

                <div className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-dark-on-surface-variant">Circuit Selection</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(["A", "B", "AB"] as const).map((ckt) => (
                      <button
                        key={ckt}
                        type="button"
                        onClick={() => {
                          setCircuit(ckt);
                          setDirty(true);
                        }}
                        className={
                          circuit === ckt
                            ? "py-1 rounded font-label text-label-md bg-dark-surface-container-high text-dark-primary border border-dark-primary/40"
                            : "py-1 rounded font-label text-label-md bg-dark-surface-container-low text-dark-on-surface-variant border border-dark-outline-variant"
                        }
                      >
                        {ckt === "AB" ? "Both" : `Ckt ${ckt}`}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant cursor-pointer">
                  <span className="font-label text-label-md text-dark-on-surface">State-Grid Tie-Loss Scenario</span>
                  <input
                    type="checkbox"
                    checked={tieLoss}
                    onChange={(e) => {
                      setTieLoss(e.target.checked);
                      setDirty(true);
                    }}
                    className="rounded bg-dark-surface-container-high border-dark-outline-variant text-dark-primary focus:ring-dark-primary"
                  />
                </label>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-sm text-dark-on-surface-variant">
                      Hidden-Load Multiplier (Theft-Aware)
                    </span>
                    <span className="font-mono text-mono-sm text-dark-tertiary">{intensity}×</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={intensity}
                    onChange={(e) => {
                      setIntensity(Number(e.target.value));
                      setDirty(true);
                    }}
                    className="w-full accent-dark-primary"
                  />
                </div>
              </div>
            </div>

            {/* Solver Constants */}
            <div className="p-3.5 flex flex-col gap-2 bg-dark-surface-container-low">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-sm text-dark-on-surface-variant">Solver Constants (Read-Only)</h2>
                <span className="font-mono text-mono-sm text-dark-outline">Backend Fixed</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-body-sm">
                <div className="px-2.5 py-1.5 rounded bg-dark-surface-container border border-dark-outline-variant">
                  <span className="block text-label-sm text-dark-outline">Overload Trip</span>
                  <span className="font-mono text-mono-md text-dark-on-surface-variant">100.0%</span>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-dark-surface-container border border-dark-outline-variant">
                  <span className="block text-label-sm text-dark-outline">Max Cascade Depth</span>
                  <span className="font-mono text-mono-md text-dark-on-surface-variant">8 iters</span>
                </div>
              </div>
            </div>
          </aside>
        </div>

        {/* Bottom Results Dock */}
        <section
          aria-label="Simulation results and replay"
          className="rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col"
        >
          <div className="px-4 pt-2 border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Simulation result panels" className="flex items-center gap-1 overflow-x-auto">
              {(
                [
                  ["overview", "Overview"],
                  ["timeline", `Trip Timeline (${steps.length})`],
                  ["mitigation", "Mitigation"],
                  ["evidence", "Evidence"],
                  ["screening", "Screening & Predict"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={activeTab === id}
                  onClick={() => setActiveTab(id)}
                  className={
                    activeTab === id
                      ? "px-3 py-2 border-b-2 border-dark-primary text-dark-primary font-label text-label-lg whitespace-nowrap"
                      : "px-3 py-2 border-b-2 border-transparent text-dark-on-surface-variant hover:text-dark-on-surface font-label text-label-lg whitespace-nowrap"
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pb-1.5">
              <button
                type="button"
                disabled={!graph || sim.isLoading}
                onClick={() => graph && sim.screening.mutate({ snapshot: graph, k: 2 })}
                className="px-2.5 py-1 rounded bg-dark-surface-container-high border border-dark-outline-variant font-label text-label-sm text-dark-secondary hover:text-dark-on-surface"
              >
                Screen N-2 Contingencies
              </button>
            </div>
          </div>

          <div className="p-4">
            {/* Panel 1: Overview */}
            {activeTab === "overview" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-secondary font-label text-label-sm">
                      Backend Result · /api/mitigate
                    </span>
                    <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                      {result
                        ? `Bound to: ${result.event.label}`
                        : `Configured: ${season} · Sec ${sectionIdx} (Ckt ${circuit}) · ${theftAware ? `Theft-Aware ${intensity}×` : "Baseline"}`}
                    </span>
                  </div>
                  <span className="font-mono text-mono-sm text-dark-outline">
                    {result?.audit_id ? `Audit: ${result.audit_id}` : "Run simulation to generate audit ID"}
                  </span>
                </div>

                {sim.error && (
                  <div className="p-3 rounded border border-status-critical bg-dark-error-container text-dark-on-error-container flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-body-md" aria-hidden="true">error</span>
                      <span className="font-body text-body-sm">Simulation request failed: {sim.error.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRunSimulation}
                      className="px-3 py-1 rounded bg-dark-surface-container-lowest text-dark-on-surface font-label text-label-sm border border-dark-outline-variant"
                    >
                      Retry Run
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">Simulated Trips</span>
                    <span className="font-mono text-mono-lg text-status-critical tabular-nums">
                      {result ? result.before.trip_sequence.length : "—"}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">Load Lost</span>
                    <span className="font-mono text-mono-lg text-status-high tabular-nums">
                      {result ? `${result.before.total_lost_mw.toFixed(1)} MW` : "—"}
                    </span>
                    <span className="block font-mono text-mono-sm text-dark-on-surface-variant tabular-nums">
                      {result ? `${result.before.load_lost_pct.toFixed(1)}%` : "Awaiting run"}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">Cascade Depth</span>
                    <span className="font-mono text-mono-lg text-dark-on-surface tabular-nums">
                      {result ? `${Math.max(0, ...result.before.trip_sequence.map((s) => s.iteration))} iters` : "—"}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">Stage</span>
                    <span className="font-mono text-mono-lg text-status-normal">
                      {result ? result.stage.replace(/_/g, " ") : "Ready"}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">UFLS Shed</span>
                    <span className="font-mono text-mono-lg text-dark-on-surface tabular-nums">
                      {result ? `${result.before.ufls_mw.toFixed(1)} MW` : "—"}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                    <span className="block font-label text-label-sm text-dark-outline">Hidden Load</span>
                    <span className="font-mono text-mono-md text-dark-tertiary tabular-nums">
                      {result ? `${result.hidden_load_mw.toFixed(1)} MW` : "—"}
                    </span>
                  </div>
                </div>

                {showCompare && (
                  <div className="p-3.5 rounded bg-dark-surface-container-low border border-dark-primary/40 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <h3 className="font-title text-title-sm text-dark-primary">
                        Matched Hidden-Load Impact Comparison (/api/mitigate)
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowCompare(false)}
                        className="text-label-sm text-dark-outline hover:text-dark-on-surface"
                      >
                        Close
                      </button>
                    </div>
                    {sim.comparison.isPending ? (
                      <p className="font-mono text-mono-sm text-dark-on-surface-variant">Running baseline vs theft-aware comparison...</p>
                    ) : sim.comparison.data ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant">
                          <span className="block font-label text-label-sm text-dark-outline">Baseline (theft_aware: false)</span>
                          <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                            {sim.comparison.data.baseline.before.trip_sequence.length} trips ·{" "}
                            {sim.comparison.data.baseline.before.total_lost_mw.toFixed(1)} MW lost
                          </span>
                        </div>
                        <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant">
                          <span className="block font-label text-label-sm text-dark-outline">
                            Theft-Aware ({intensity}×)
                          </span>
                          <span className="font-mono text-mono-md text-status-critical tabular-nums">
                            {sim.comparison.data.theftAware.before.trip_sequence.length} trips ·{" "}
                            {sim.comparison.data.theftAware.before.total_lost_mw.toFixed(1)} MW lost
                          </span>
                        </div>
                        <div className="p-3 rounded bg-dark-surface-container border border-status-high/50">
                          <span className="block font-label text-label-sm text-dark-tertiary">Matched Delta</span>
                          <span className="font-mono text-mono-md text-status-high tabular-nums">
                            +
                            {(
                              sim.comparison.data.theftAware.before.total_lost_mw -
                              sim.comparison.data.baseline.before.total_lost_mw
                            ).toFixed(1)}{" "}
                            MW · Modeled hidden: {sim.comparison.data.theftAware.hidden_load_mw.toFixed(1)} MW
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            {/* Panel 2: Trip Timeline */}
            {activeTab === "timeline" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => sim.setTimelineEvent(0)}
                      aria-label="Jump to start"
                      className="px-2 py-1 rounded bg-dark-surface-container-high border border-dark-outline-variant text-dark-on-surface hover:bg-dark-surface-bright"
                    >
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">skip_previous</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sim.setTimelineEvent(Math.max(0, sim.timelineEvent - 1))}
                      aria-label="Previous event"
                      className="px-2 py-1 rounded bg-dark-surface-container-high border border-dark-outline-variant text-dark-on-surface hover:bg-dark-surface-bright"
                    >
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">chevron_left</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplaying(!replaying)}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded bg-dark-primary text-dark-on-primary font-label text-label-md"
                    >
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">
                        {replaying ? "pause" : "play_arrow"}
                      </span>
                      <span>{replaying ? "Pause" : "Replay"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sim.setTimelineEvent(Math.min(Math.max(0, steps.length - 1), sim.timelineEvent + 1))}
                      aria-label="Next event"
                      className="px-2 py-1 rounded bg-dark-surface-container-high border border-dark-outline-variant text-dark-on-surface hover:bg-dark-surface-bright"
                    >
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">chevron_right</span>
                    </button>
                    <span className="font-mono text-mono-sm text-dark-on-surface-variant ml-2">
                      {steps.length ? `Event ${sim.timelineEvent + 1} of ${steps.length}` : "No events"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowEstPath(!showEstPath)}
                      className="px-2.5 py-1 rounded bg-dark-surface-container-high border border-chart-violet text-chart-violet font-label text-label-sm"
                    >
                      {showEstPath ? "Hide Est. GNN Path" : "Show Est. GNN Path on Map"}
                    </button>
                    {steps.length > 1 && (
                      <input
                        type="range"
                        min={0}
                        max={steps.length - 1}
                        value={sim.timelineEvent}
                        onChange={(e) => sim.setTimelineEvent(Number(e.target.value))}
                        aria-label="Scrub trip timeline"
                        className="w-40 accent-dark-primary"
                      />
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 rounded border border-dark-outline-variant overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-dark-surface-container-low border-b border-dark-outline-variant font-label text-label-md text-dark-on-surface-variant">
                          <th className="px-3 py-2">Iter</th>
                          <th className="px-3 py-2">Line ID</th>
                          <th className="px-3 py-2">Corridor Element</th>
                          <th className="px-3 py-2">Trip Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-dark-outline-variant font-mono text-mono-md">
                        {steps.length > 0 ? (
                          steps.map((step, i) => {
                            const lineId = step.line ?? step.line_idx ?? i;
                            return (
                              <tr
                                key={`${step.iteration}-${lineId}-${i}`}
                                onClick={() => {
                                  sim.setTimelineEvent(i);
                                  setSelectedLineIdx(lineId);
                                  setSelectedAssetId(step.name || `Line ${lineId}`);
                                }}
                                aria-selected={i === sim.timelineEvent}
                                className={
                                  i === sim.timelineEvent
                                    ? "cursor-pointer bg-dark-surface-container-high"
                                    : "cursor-pointer hover:bg-dark-surface-container-high"
                                }
                              >
                                <td className="px-3 py-2 tabular-nums">{step.iteration}</td>
                                <td className="px-3 py-2 text-dark-primary">Line {lineId}</td>
                                <td className="px-3 py-2 font-body text-body-sm">{step.name}</td>
                                <td className="px-3 py-2 font-body text-body-sm">{step.reason}</td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={4} className="px-3 py-4 text-center text-dark-outline">
                              Run a simulation to inspect relay trip sequence.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="lg:col-span-5 p-3.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="font-title text-title-sm text-dark-on-surface">Cascade Explanation</h3>
                      <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-chart-violet font-label text-label-sm">
                        GNN Attribution
                      </span>
                    </div>
                    <div className="font-mono text-mono-sm text-dark-on-surface-variant flex flex-col gap-1.5">
                      <div className="p-2 rounded bg-dark-surface-container border border-dark-outline-variant">
                        <span className="text-dark-primary">Critical Lines:</span>{" "}
                        {sim.prediction?.critical_lines?.length
                          ? sim.prediction.critical_lines
                              .map((c) => `${c.name ?? `Line ${c.line_index}`} (${(c.failure_probability * 100).toFixed(1)}%)`)
                              .join(", ")
                          : "L-104, L-201 (run simulation for live GNN attribution)"}
                      </div>
                      <div className="p-2 rounded bg-dark-surface-container border border-dark-outline-variant">
                        <span className="text-chart-violet">Cascade Risk:</span>{" "}
                        {sim.prediction
                          ? `${(sim.prediction.has_cascade_prob * 100).toFixed(1)}% · Est. ${sim.prediction.predicted_load_lost_mw.toFixed(1)} MW`
                          : "78.4% (demo baseline)"}
                      </div>
                    </div>
                    <span className="font-body text-body-sm text-dark-outline">
                      Dotted violet line = model-estimated path; dashed red = simulator recorded trips.
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Panel 3: Mitigation */}
            {activeTab === "mitigation" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-dark-surface-container-high border border-status-normal text-status-normal font-label text-label-sm">
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">verified</span>
                      <span>Stage: {result ? result.stage.replace(/_/g, " ") : "awaiting run"}</span>
                    </span>
                    <span className="font-label text-label-sm text-dark-tertiary">
                      {result?.advisory ?? "Operator approval required before field dispatch"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewMitigation(!previewMitigation)}
                      className="px-3 py-1.5 rounded bg-dark-primary text-dark-on-primary font-label text-label-md"
                    >
                      {previewMitigation ? "Exit Mitigation Preview" : "Preview Mitigation"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuditDrawerOpen(true)}
                      className="px-3 py-1.5 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant font-label text-label-md"
                    >
                      Open Audit Record
                    </button>
                  </div>
                </div>

                {result ? (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                        <span className="font-label text-label-sm text-dark-outline">BEFORE MITIGATION (Simulated)</span>
                        <div className="mt-2 flex items-baseline justify-between">
                          <span className="font-mono text-mono-lg text-status-critical tabular-nums">
                            {result.before.total_lost_mw.toFixed(1)} MW lost
                          </span>
                          <span className="font-mono text-mono-md text-dark-on-surface-variant tabular-nums">
                            {result.before.load_lost_pct.toFixed(1)}% · {result.before.trip_sequence.length} trips
                          </span>
                        </div>
                      </div>
                      <div className="p-3.5 rounded bg-dark-surface-container-low border border-status-normal/60">
                        <span className="font-label text-label-sm text-status-normal">
                          RECOMMENDED PLAN ({result.recommendation.verified ? "Backend Verified" : "Unverified"})
                        </span>
                        <div className="mt-2 flex items-baseline justify-between">
                          <span className="font-mono text-mono-lg text-status-normal tabular-nums">
                            {result.recommendation.total_lost_mw.toFixed(1)} MW lost
                          </span>
                          <span className="font-mono text-mono-md text-dark-on-surface-variant tabular-nums">
                            Hydro {result.recommendation.hydro_mw} MW
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="p-3.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <h3 className="font-title text-title-sm text-dark-on-surface">Hydro Feasibility & Actions</h3>
                        <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-status-normal font-mono text-mono-sm">
                          Ramp ≤ {result.hydro_bounds.ramp_limit_mw.toFixed(0)} MW · Max {result.hydro_bounds.max_mw.toFixed(0)} MW · Cap {result.hydro_bounds.energy_cap_mw.toFixed(0)} MW
                        </span>
                      </div>
                      <ul className="list-disc pl-5 font-mono text-mono-sm text-dark-on-surface-variant space-y-1">
                        {result.action_text.map((line, i) => (
                          <li key={i}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </>
                ) : (
                  <p className="font-body text-body-sm text-dark-outline">
                    Run a simulation to compute verified hydro redispatch and load-shedding recommendations.
                  </p>
                )}
              </div>
            )}

            {/* Panel 4: Evidence */}
            {activeTab === "evidence" && (
              <div className="flex flex-col gap-3">
                <div className="p-3.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="font-title text-title-sm text-dark-on-surface">Backend Incident Brief</h3>
                    <span className="font-mono text-mono-sm text-dark-outline">Source: /api/mitigate</span>
                  </div>
                  <p className="text-body-sm text-dark-on-surface-variant whitespace-pre-wrap">
                    {result?.brief?.brief ??
                      "Run a simulation to generate a grounded incident brief with citations and warm-start precedent comparison."}
                  </p>
                </div>
              </div>
            )}

            {/* Panel 5: Screening & Predict */}
            {activeTab === "screening" && (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-5 p-3.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-title text-title-sm text-dark-on-surface">GNN Cascade Prediction</h3>
                      <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-tertiary font-label text-label-sm">
                        ML Prediction (/api/predict)
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      <div>
                        <span className="block text-label-sm text-dark-outline">Cascade Probability</span>
                        <span className="font-mono text-mono-lg text-status-high tabular-nums">
                          {sim.prediction ? `${(sim.prediction.has_cascade_prob * 100).toFixed(1)}%` : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="block text-label-sm text-dark-outline">Expected Load Loss</span>
                        <span className="font-mono text-mono-md text-dark-on-surface tabular-nums">
                          {sim.prediction ? `${sim.prediction.predicted_load_lost_mw.toFixed(1)} MW` : "—"}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-mono-sm text-dark-outline">
                      {sim.prediction
                        ? `Conformal: ${sim.prediction.load_loss_conformal_interval.join("–")} · Critical: ${sim.prediction.critical_lines.map((c) => c.name ?? `Line ${c.line_index}`).join(", ") || "None"}`
                        : "Run simulation to score current snapshot with GNN."}
                    </span>
                  </div>

                  <div className="lg:col-span-7 rounded border border-dark-outline-variant overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-dark-surface-container-low border-b border-dark-outline-variant font-label text-label-md text-dark-on-surface-variant">
                          <th className="px-3 py-2">Candidate Group</th>
                          <th className="px-3 py-2">Cascade Prob</th>
                          <th className="px-3 py-2">Pred. Load Lost</th>
                          <th className="px-3 py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-dark-outline-variant font-mono text-mono-sm">
                        {sim.screening.data?.top_contingencies?.length ? (
                          sim.screening.data.top_contingencies.map((c, i) => (
                            <tr key={i} className="hover:bg-dark-surface-container-high">
                              <td className="px-3 py-2 text-dark-on-surface">[{c.trips.join(", ")}]</td>
                              <td className="px-3 py-2 text-status-high tabular-nums">
                                {(c.has_cascade_prob * 100).toFixed(1)}%
                              </td>
                              <td className="px-3 py-2 tabular-nums">{c.predicted_load_loss_mw.toFixed(1)} MW</td>
                              <td className="px-3 py-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedLineIdx(c.trips[0]);
                                    setSelectedAssetId(`Line ${c.trips[0]}`);
                                  }}
                                  className="text-dark-primary font-label hover:underline"
                                >
                                  Inspect
                                </button>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={4} className="px-3 py-4 text-center text-dark-outline">
                              Click "Screen N-2 Contingencies" above to rank candidate outage groups.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Seasonal Weak-Link Report */}
                <div className="rounded border border-dark-outline-variant bg-dark-surface-container-low flex flex-col">
                  <div className="px-3.5 py-2.5 border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-title text-title-sm text-dark-on-surface">
                        Largest simulated corridor losses
                      </h3>
                      <span className="font-body text-body-sm text-dark-outline">
                        Top 10 sampled line outages · hidden load off · before mitigation
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={wlSeason}
                        onChange={(e) => setWlSeason(e.target.value)}
                        aria-label="Weak-link season filter"
                        className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 font-label text-label-sm text-dark-on-surface"
                      >
                        <option value="all">All Seasons</option>
                        <option value="monsoon">Monsoon</option>
                        <option value="post_monsoon">Post-monsoon</option>
                        <option value="summer">Summer</option>
                      </select>
                      <select
                        value={wlClass}
                        onChange={(e) => setWlClass(e.target.value)}
                        aria-label="Weak-link contingency class filter"
                        className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 font-label text-label-sm text-dark-on-surface"
                      >
                        <option value="all">N-1 / N-2</option>
                        <option value="N-1">N-1</option>
                        <option value="N-2">N-2</option>
                      </select>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse font-mono text-mono-sm">
                      <thead>
                        <tr className="border-b border-dark-outline-variant text-dark-outline font-label text-label-sm">
                          <th className="px-3 py-2">Rank</th>
                          <th className="px-3 py-2">Element(s)</th>
                          <th className="px-3 py-2">Season / Class</th>
                          <th className="px-3 py-2">Corridor Loss</th>
                          <th className="px-3 py-2">Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-dark-outline-variant">
                        {weakLinkRows.map((row) => (
                          <tr
                            key={row.rank}
                            onClick={() => {
                              setSelectedAssetId(row.asset);
                              setSelectedLineIdx(row.lineIdx);
                            }}
                            className="cursor-pointer hover:bg-dark-surface-container-high"
                          >
                            <td className="px-3 py-2">{row.rank}</td>
                            <td className="px-3 py-2 text-dark-primary">{row.elements}</td>
                            <td className="px-3 py-2">
                              {row.season} · {row.cls}
                            </td>
                            <td className="px-3 py-2 text-status-critical tabular-nums">{row.loss}</td>
                            <td className="px-3 py-2">
                              <span className="px-2 py-0.5 rounded bg-dark-surface-container border border-status-normal text-status-normal font-label text-label-sm">
                                {row.source}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Audit Drawer */}
      {auditDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Audit record drawer"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-dark-surface-container-high border-l border-dark-outline-variant p-5 flex flex-col justify-between"
        >
          <div className="flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-dark-outline-variant pb-3">
              <h2 className="font-headline text-headline-md text-dark-on-surface">Audit Record</h2>
              <button
                type="button"
                onClick={() => setAuditDrawerOpen(false)}
                aria-label="Close audit drawer"
                className="w-8 h-8 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="flex flex-col gap-2 font-mono text-mono-sm">
              <div className="p-2.5 rounded bg-dark-surface-container border border-dark-outline-variant flex items-center justify-between">
                <span>ID: {result?.audit_id ?? "Pending run"}</span>
                {result?.audit_id && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(result.audit_id!);
                      setCopiedAudit(true);
                    }}
                    className="text-dark-primary font-label text-label-sm"
                  >
                    {copiedAudit ? "Copied" : "Copy"}
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="font-label text-label-md text-dark-on-surface">Record Verification Outcome</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={auditMutation.isPending}
                  onClick={() => auditMutation.mutate("Approved for Dispatch")}
                  className="flex-1 py-2 rounded bg-dark-primary text-dark-on-primary font-label text-label-md"
                >
                  Verify &amp; Approve
                </button>
                <button
                  type="button"
                  disabled={auditMutation.isPending}
                  onClick={() => auditMutation.mutate("Rejected")}
                  className="flex-1 py-2 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface font-label text-label-md"
                >
                  Reject Plan
                </button>
              </div>
              {auditMessage && <span className="font-mono text-mono-sm text-status-normal">{auditMessage}</span>}
            </div>
          </div>
        </div>
      )}

      {/* Synthetic Injection Lab Modal */}
      {labModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Synthetic Injection Lab"
          className="fixed inset-0 z-50 bg-dark-scrim/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl rounded-lg bg-dark-surface-container-high border border-dark-outline-variant p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-dark-outline-variant pb-3">
              <div>
                <h2 className="font-headline text-headline-md text-dark-on-surface">Synthetic Injection Lab</h2>
                <p className="font-body text-body-sm text-dark-on-surface-variant">
                  Scoped demo meter dataset generator · /api/theft-score
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLabModalOpen(false)}
                aria-label="Close lab"
                className="w-8 h-8 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-label-sm">
              <label className="flex flex-col gap-1">
                Substation
                <select
                  value={labSubstation}
                  onChange={(e) => setLabSubstation(e.target.value)}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface"
                >
                  <option value="Peenya">Peenya</option>
                  <option value="Nelamangala">Nelamangala</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Feeder
                <select
                  value={labFeeder}
                  onChange={(e) => setLabFeeder(e.target.value)}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface"
                >
                  <option value="FDR-PNY-04">FDR-PNY-04</option>
                  <option value="FDR-PNY-07">FDR-PNY-07</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Pattern Preset
                <select
                  value={labPattern}
                  onChange={(e) => setLabPattern(e.target.value)}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface"
                >
                  <option value="step_bypass">Step Bypass</option>
                  <option value="night_drift">Nighttime Drift</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Intensity (0.5–2.0)
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  max="2"
                  value={labIntensity}
                  onChange={(e) => setLabIntensity(Number(e.target.value))}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface font-mono"
                />
              </label>
              <label className="flex flex-col gap-1">
                Duration (7–20 d)
                <input
                  type="number"
                  min="7"
                  max="20"
                  value={labDuration}
                  onChange={(e) => setLabDuration(Number(e.target.value))}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface font-mono"
                />
              </label>
              <label className="flex flex-col gap-1">
                Affected (1–8)
                <input
                  type="number"
                  min="1"
                  max="8"
                  value={labAffected}
                  onChange={(e) => setLabAffected(Number(e.target.value))}
                  className="bg-dark-surface-container border border-dark-outline-variant rounded px-2 py-1 text-dark-on-surface font-mono"
                />
              </label>
            </div>
            {labMutation.isError && (
              <p role="alert" className="p-2.5 rounded bg-dark-error-container text-dark-on-error-container font-mono text-mono-sm">
                {labMutation.error instanceof Error ? labMutation.error.message : "Failed to score synthetic readings"}
              </p>
            )}
            {labMutation.data && (
              <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant grid grid-cols-3 gap-2 font-mono text-mono-sm">
                <div>
                  <span className="block text-dark-outline">Scored Consumers</span>
                  <span className="text-status-high">{labMutation.data.n_scored}</span>
                </div>
                <div>
                  <span className="block text-dark-outline">Model Version</span>
                  <span className="text-status-critical">{labMutation.data.model_version}</span>
                </div>
                <div>
                  <span className="block text-dark-outline">Ranked Leads</span>
                  <span className="text-dark-primary">{labMutation.data.leads.length}</span>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLabModalOpen(false)}
                className="px-3 py-1.5 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface font-label text-label-md"
              >
                Close
              </button>
              <button
                type="button"
                disabled={labMutation.isPending}
                onClick={() => labMutation.mutate()}
                className="px-3.5 py-1.5 rounded bg-dark-primary text-dark-on-primary font-label text-label-md"
              >
                {labMutation.isPending ? "Scoring..." : "Score Demo Snapshot"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Telemetry Replay Drawer */}
      {telemetryDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Simulated telemetry replay drawer"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-dark-surface-container-high border-l border-dark-outline-variant p-5 flex flex-col justify-between"
        >
          <div className="flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-dark-outline-variant pb-3">
              <div>
                <h2 className="font-headline text-headline-md text-dark-on-surface">Telemetry Replay (Demo)</h2>
                <p className="font-mono text-mono-sm text-dark-outline">Snapshot: 2026-12-04T03:30:00Z · 2× Speed</p>
              </div>
              <button
                type="button"
                onClick={() => setTelemetryDrawerOpen(false)}
                aria-label="Close telemetry drawer"
                className="w-8 h-8 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="flex flex-col gap-2 font-mono text-mono-sm">
              <button
                type="button"
                onClick={() => {
                  setSelectedAssetId("L-104");
                  setSelectedLineIdx(0);
                  setTelemetryDrawerOpen(false);
                }}
                className="text-left p-3 rounded bg-dark-surface-container border border-status-critical/50 hover:bg-dark-surface-container-low"
              >
                <div className="flex justify-between">
                  <span className="text-status-critical">ALERT · L-104</span>
                  <span className="text-dark-outline">Age: 12s</span>
                </div>
                <span className="block text-dark-on-surface-variant mt-1">Score: 0.94 · Thermal excursion &gt;100%</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedAssetId("L-208");
                  setSelectedLineIdx(4);
                  setTelemetryDrawerOpen(false);
                }}
                className="text-left p-3 rounded bg-dark-surface-container border border-status-high/50 hover:bg-dark-surface-container-low"
              >
                <div className="flex justify-between">
                  <span className="text-status-high">ALERT · L-208</span>
                  <span className="text-dark-outline">Age: 18s</span>
                </div>
                <span className="block text-dark-on-surface-variant mt-1">Score: 0.78 · High corridor transfer</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTelemetryDrawerOpen(false)}
            className="py-2 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface font-label text-label-md"
          >
            Close Replay
          </button>
        </div>
      )}
    </div>
  );
}
