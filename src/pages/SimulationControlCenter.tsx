// src/pages/SimulationControlCenter.tsx
import { useState, useCallback } from "react";
import { Header, PageLayout } from "@components/layout";
import { CorridorMap } from "@components/map";
import { ContingencyForm, SimulationSettings, TheftInjectionForm } from "@components/forms";
import { RecommendationPanel, MetricCards, AIBriefPanel } from "@components/panels";
import { Alert, Button, Expander, Card, Badge, MetricCard } from "@components/ui";
import { useGridSimulation, useCorridorSections } from "@hooks";
import {
  useFeederBalanceData,
  useInspectionLeadsData,
  useTheftMetricsData,
  useMitigationMetricsData,
} from "@hooks/useStaticData";
import type { CorridorSection, LineLoading, FeederBalanceRow, MitigateResponse } from "@api/types";
import { SEASON_HYDRO_MW } from "@api/types";

export function SimulationControlCenter() {
  const [season, setSeason] = useState<"monsoon" | "post_monsoon" | "summer">("post_monsoon");
  const [intensity, setIntensity] = useState(3.0);
  const [theftAware, setTheftAware] = useState(false);
  const [mapMode, setMapMode] = useState<"grid-resilience" | "loss-theft" | "combined">("grid-resilience");
  const [applyPlan, setApplyPlan] = useState(false);
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [selectedFeeder, setSelectedFeeder] = useState<string | null>(null);
  const [pendingLine, setPendingLine] = useState<number | null>(null);

  const sections = useCorridorSections();
  const feederData = useFeederBalanceData();
  const theftLeads = useInspectionLeadsData();
  const theftMetrics = useTheftMetricsData();
  const mitigationMetrics = useMitigationMetricsData();

  const {
    result,
    prediction,
    config,
    timelineEvent,
    impactComparison,
    runSimulation,
    runImpactComparison,
    resetScenario,
    setTimelineEvent,
    isLoading,
    error,
  } = useGridSimulation();

  // Build line loadings from result
  const lineLoadings: LineLoading[] = []; // Would come from pandapower network
  const trippedLines = result?.before.trip_sequence.map(s => s.line_idx) || [];
  const loadingOverride = result?.before.critical_lines.reduce((acc, c) => {
    // This is a simplification - actual loading would come from network result
    return acc;
  }, {} as Record<number, number>) || {};

  // Build bus km mapping
  const busKm: Record<number, number> = {};
  // This would come from the network

  const hydroMw = SEASON_HYDRO_MW[season];
  const tieMw = season === "summer" ? 200 : 0;
  const hiddenLoadMw = result?.hidden_load_mw || 0;

  const handleLineSelect = useCallback((lineId: number) => {
    setSelectedLine(lineId);
    setPendingLine(lineId);
  }, []);

  const handleFeederSelect = useCallback((feederId: string) => {
    setSelectedFeeder(feederId);
  }, []);

  const handleSubstationSelect = useCallback((substation: string) => {
    // Could update injection form
  }, []);

  const handleBusSelect = useCallback((busId: number) => {
    // Handle bus selection
  }, []);

  const handleSimulate = (lines: number[], tieLoss: boolean) => {
    const depth = config?.depth || 10;
    const threshold = config?.threshold || 100;
    runSimulation(season, lines, depth, threshold, tieLoss, theftAware, intensity);
    setApplyPlan(false);
  };

  const handleReset = () => {
    resetScenario();
    setSelectedLine(null);
    setPendingLine(null);
    setApplyPlan(false);
  };

  const handleImpactComparison = () => {
    if (!config?.lines.length) {
      alert("Select contingency lines first");
      return;
    }
    runImpactComparison(season, config.lines, config.depth, config.threshold, config.tie_loss, intensity);
  };

  const handleTheftInjection = (params: any) => {
    // This would call the synthetic injection endpoint
    console.log("Theft injection:", params);
  };

  // Compute neighbor lines
  const neighborLines = selectedLine && result ? [] : []; // Would compute from network topology

  return (
    <div className="page-content">
      <Header
        season={season}
        onSeasonChange={setSeason}
        intensity={intensity}
        onIntensityChange={setIntensity}
        theftAware={theftAware}
        hydroMw={hydroMw}
        tieMw={tieMw}
      />

      <div className="mb-3">
        <label className="toggle" style={{ display: "inline-flex" }}>
          <input
            type="checkbox"
            checked={theftAware}
            onChange={e => setTheftAware(e.target.checked)}
          />
          <span className="toggle-slider"></span>
          <span className="toggle-label">🔓 Enable Theft-Aware Mode</span>
        </label>
      </div>

      <div className="grid-2 gap-4" style={{ gridTemplateColumns: "4.3fr 1.35fr" }}>
        {/* Map Column */}
        <div>
          <div className="radio-group mb-3" style={{ maxWidth: "600px" }}>
            {["grid-resilience", "loss-theft", "combined"].map(mode => (
              <label key={mode} className="radio-item" style={{ flex: 1 }}>
                <input
                  type="radio"
                  name="map-mode"
                  value={mode}
                  checked={mapMode === mode}
                  onChange={() => setMapMode(mode as any)}
                />
                <span className="radio-label text-center">
                  {mode === "grid-resilience" ? "Grid Resilience" : mode === "loss-theft" ? "Loss & Theft" : "Combined"}
                </span>
              </label>
            ))}
          </div>

          <h3 className="mb-2">Corridor network · select a circuit marker</h3>
          <CorridorMap
            sections={sections}
            lineLoadings={lineLoadings}
            trippedLines={trippedLines}
            selectedLine={selectedLine}
            neighborLines={neighborLines}
            feederData={feederData || []}
            selectedFeeder={selectedFeeder}
            demoFeeder={null}
            loadingOverride={loadingOverride}
            affectedBuses={[]}
            mode={mapMode}
            onLineSelect={handleLineSelect}
            onFeederSelect={handleFeederSelect}
            onSubstationSelect={handleSubstationSelect}
            onBusSelect={handleBusSelect}
            busKm={busKm}
          />

          <div className="legend mt-2">
            <span className="legend-item"><span className="legend-dot line" style={{ background: "#22c55e" }}></span> Normal ({"<"}70%)</span>
            <span className="legend-item"><span className="legend-dot line" style={{ background: "#f39c12" }}></span> High load (70–95%)</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: "#c0392b", borderRadius: "50%" }}></span> Tripped / Critical (≥95%)</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: "#6366f1", borderRadius: "50%", width: "12px", height: "12px" }}></span> Substation</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: "#f59e0b", borderRadius: "50%" }}></span> Feeder lead</span>
          </div>
        </div>

        {/* Panel Column */}
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Selected Element */}
          <Card>
            <h4 className="mb-2">Selected Element</h4>
            {selectedLine !== null && (
              <div>
                <strong>Transmission line {selectedLine}</strong>
                <p className="text-sm text-muted mt-1">Section {sections.find(s => s.line_a === selectedLine || s.line_b === selectedLine)?.section} · circuit {sections.find(s => s.line_a === selectedLine) ? "A" : "B"}</p>
              </div>
            )}
            {selectedFeeder && (
              <div>
                <strong>Feeder {selectedFeeder}</strong>
                <p className="text-sm text-muted mt-1">Selected from existing feeder loss leads</p>
              </div>
            )}
            {!selectedLine && !selectedFeeder && (
              <p className="text-muted">Select a line marker or feeder marker on the map to inspect it.</p>
            )}
          </Card>

          {/* Contingency Form */}
          <ContingencyForm
            sections={sections}
            selectedLine={pendingLine || selectedLine}
            onSubmit={handleSimulate}
            onReset={handleReset}
            disabled={isLoading}
          />

          {/* Simulation Settings */}
          <SimulationSettings
            threshold={config?.threshold || 100}
            onThresholdChange={v => {}}
            depth={config?.depth || 10}
            onDepthChange={v => {}}
            theftAware={theftAware}
            onTheftAwareChange={setTheftAware}
            intensity={intensity}
            onIntensityChange={setIntensity}
            tieImportMw={tieMw}
          />

          {/* Action Buttons */}
          <div className="grid-2 gap-2">
            <Button variant="primary" fullWidth onClick={handleImpactComparison} disabled={!config?.lines.length || isLoading}>
              Run Before vs After Theft Impact
            </Button>
            <Button variant="secondary" fullWidth onClick={handleReset} disabled={isLoading}>
              Reset Scenario
            </Button>
          </div>

          {/* Theft Injection Panel */}
          <TheftInjectionForm
            feederSummary={feederData}
            onInject={handleTheftInjection}
            loading={isLoading}
          />
        </div>
      </div>

      {/* Results Section */}
      {result && (
        <div className="mt-4">
          <h3 className="mb-3">📊 Latest Simulation Run</h3>
          <MetricCards cards={[
            { label: "Actual Lines Tripped", value: result.before.trip_sequence.length },
            { label: "Load Lost", value: `${result.before.total_lost_mw.toFixed(1)} MW`, delta: `${result.before.load_lost_pct.toFixed(1)}%` },
            { label: "Cascade Depth", value: result.before.trip_sequence.length > 0 ? Math.max(...result.before.trip_sequence.map(s => s.iteration)) : 0 },
            { label: "Affected Buses", value: 0 }, // Would come from result
          ]} />

          <p className="text-sm text-muted mt-2">
            AC cascade simulator · {result.stage} · converged: {result.before.verified ? "yes" : "no"} ·
            initial lines: {config?.lines.join(", ") || "none"} · tie loss: {config?.tie_loss ? "yes" : "no"}
          </p>

          {prediction && (
            <Alert variant="info" className="mt-3">
              ⚡ Cascade GNN estimate: probability <strong>{(prediction.has_cascade_prob * 100).toFixed(2)}%</strong> |
              predicted load loss <strong>{prediction.predicted_load_lost_mw.toFixed(1)} MW</strong> (rapid screening estimate)
            </Alert>
          )}

          {/* Recommendation Panel */}
          <RecommendationPanel
            mitigation={result}
            onApplyToggle={setApplyPlan}
            applyPlan={applyPlan}
          />

          {/* AI Brief */}
          <AIBriefPanel mitigation={result} />

          {/* Cascade Event Sequence */}
          <Expander title="📋 Cascade Event Sequence (Relay Trips)" defaultOpen={!!result}>
            {result.before.trip_sequence.length > 0 ? (
              <>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Step</th><th>Line</th><th>Cause</th><th>Loading %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.before.trip_sequence.map((step, i) => (
                      <tr key={i} style={{ background: i === timelineEvent ? "rgba(56, 189, 248, 0.1)" : "" }}>
                        <td>{step.iteration}</td>
                        <td className="font-mono">{step.line_idx}</td>
                        <td>{step.reason}</td>
                        <td>{step.loading_pct?.toFixed(1) || "N/A"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.before.trip_sequence.length > 1 && (
                  <div className="mt-3">
                    <label className="form-label">Highlight Trip Event</label>
                    <input
                      type="range"
                      className="form-slider"
                      min={0}
                      max={result.before.trip_sequence.length - 1}
                      step={1}
                      value={timelineEvent}
                      onChange={e => setTimelineEvent(Number(e.target.value))}
                    />
                    <p className="text-sm text-muted mt-1">
                      Trip event {timelineEvent + 1} of {result.before.trip_sequence.length} ·
                      cascade round {result.before.trip_sequence[timelineEvent].iteration} ·
                      line {result.before.trip_sequence[timelineEvent].line_idx} {result.before.trip_sequence[timelineEvent].name} ·
                      {result.before.trip_sequence[timelineEvent].reason} ·
                      loading {result.before.trip_sequence[timelineEvent].loading_pct?.toFixed(1) || "N/A"}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted">Run a grid simulation above to populate the chronological trip sequence.</p>
            )}
          </Expander>

          {/* Impact Comparison */}
          {impactComparison && (
            <Expander title="⚖️ Clean vs Theft-Aware Impact Comparison" defaultOpen>
              <div className="grid-4 gap-3 mb-3">
                <MetricCard label="Baseline Trips" value={impactComparison.baseline.before.trip_sequence.length} />
                <MetricCard
                  label="Theft-Aware Trips"
                  value={impactComparison.theftAware.before.trip_sequence.length}
                  delta={impactComparison.theftAware.before.trip_sequence.length - impactComparison.baseline.before.trip_sequence.length}
                />
                <MetricCard label="Baseline Load Lost" value={`${impactComparison.baseline.before.total_lost_mw.toFixed(1)} MW`} />
                <MetricCard
                  label="Theft-Aware Load Lost"
                  value={`${impactComparison.theftAware.before.total_lost_mw.toFixed(1)} MW`}
                  delta={`${(impactComparison.theftAware.before.total_lost_mw - impactComparison.baseline.before.total_lost_mw).toFixed(1)} MW`}
                />
              </div>
              <p className="text-sm text-muted">
                Both evaluations execute identical contingencies under matched seasonal parameters.
              </p>
            </Expander>
          )}
        </div>
      )}

      {error && (
        <Alert variant="error" className="mt-4">
          Simulation error: {error.message}
        </Alert>
      )}

      {!result && !isLoading && (
        <Alert variant="info" className="mt-4">
          Choose a contingency and press <strong>Simulate</strong>. Example: post-monsoon, section 0, circuit A.
        </Alert>
      )}
    </div>
  );
}