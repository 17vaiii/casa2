// src/pages/ManagerDashboard.tsx
import { useState, useCallback } from "react";
import {
  Header,
  PageLayout,
} from "@components/layout";
import { CorridorMap } from "@components/map";
import { TheftInjectionForm } from "@components/forms";
import { FeederAnomalyBar } from "@components/charts";
import { Button, Card, Expander } from "@components/ui";
import { useFeederBalanceData, useInspectionLeadsData, useTheftMetricsData } from "@hooks/useStaticData";
import { useCorridorSections } from "@hooks/useGridSimulation";
import type { FeederBalanceRow, CorridorSection } from "@api/types";
import { SEASON_HYDRO_MW, SEASON_LABELS } from "@api/types";

export function ManagerDashboard() {
  const [season, setSeason] = useState<"monsoon" | "post_monsoon" | "summer">("post_monsoon");
  const [mapMode, setMapMode] = useState<"grid-resilience" | "loss-theft" | "combined">("grid-resilience");
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [selectedFeeder, setSelectedFeeder] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState<"all" | "high" | "medium" | "low">("all");
  const [locationFilter, setLocationFilter] = useState("All locations");

  const sections = useCorridorSections();
  const feederData = useFeederBalanceData();
  const leadsData = useInspectionLeadsData();
  const theftMetrics = useTheftMetricsData();

  const hydroMw = SEASON_HYDRO_MW[season];
  const tieMw = season === "summer" ? 200 : 0;

  const totalSuspicious = feederData?.filter(f => f.flagged).length || 0;
  const activeFailures = 0; // Would come from shared state

  const handleLineSelect = useCallback((lineId: number) => {
    setSelectedLine(lineId);
    setSelectedFeeder(null);
  }, []);

  const handleFeederSelect = useCallback((feederId: string) => {
    setSelectedFeeder(feederId);
    setSelectedLine(null);
  }, []);

  const handleSubstationSelect = useCallback((substation: string) => {
    // Could update filters
  }, []);

  const handleBusSelect = useCallback((busId: number) => {
    // Handle bus selection
  }, []);

  // Filter leads
  let filteredLeads = leadsData || [];
  if (locationFilter !== "All locations") {
    filteredLeads = filteredLeads.filter((l: any) => l.substation === locationFilter);
  }
  if (severity === "high") filteredLeads = filteredLeads.filter((l: any) => l.score >= 0.7);
  else if (severity === "medium") filteredLeads = filteredLeads.filter((l: any) => l.score >= 0.4 && l.score < 0.7);
  else if (severity === "low") filteredLeads = filteredLeads.filter((l: any) => l.score < 0.4);
  if (search) {
    const s = search.toLowerCase();
    filteredLeads = filteredLeads.filter((l: any) =>
      Object.values(l).some(v => String(v).toLowerCase().includes(s))
    );
  }

  const locations = [...new Set((leadsData || []).map((l: any) => l.substation).filter(Boolean))].sort();

  return (
    <div className="page-content">
      <Header
        season={season}
        onSeasonChange={setSeason}
        intensity={3.0}
        onIntensityChange={() => {}}
        theftAware={false}
        hydroMw={hydroMw}
        tieMw={tieMw}
      />

      <div className="grid-6 gap-3 mb-4">
        <div className="metric-card">
          <div className="metric-label">Grid State</div>
          <div className="metric-value">Monitored</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Active Failures</div>
          <div className="metric-value">{activeFailures}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Suspicious Feeders</div>
          <div className="metric-value">{totalSuspicious}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Ranked Leads</div>
          <div className="metric-value">{leadsData?.length || 0}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Demo Scenarios</div>
          <div className="metric-value">0</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Status</div>
          <div className="metric-value text-muted" style={{ fontSize: "0.8rem" }}>Local monitoring</div>
        </div>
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

          <h3 className="mb-2">Sharavathi–Bengaluru network</h3>
          <CorridorMap
            sections={sections}
            lineLoadings={[]}
            trippedLines={[]}
            selectedLine={selectedLine}
            feederData={mapMode !== "grid-resilience" ? (feederData || []) : undefined}
            selectedFeeder={selectedFeeder}
            mode={mapMode}
            onLineSelect={handleLineSelect}
            onFeederSelect={handleFeederSelect}
            onSubstationSelect={handleSubstationSelect}
            onBusSelect={handleBusSelect}
          />
          <p className="text-sm text-muted mt-2">
            The corridor uses configured distance coordinates. Feeder leads are shown at their configured parent substation as diagrammatic markers.
          </p>
        </div>

        {/* Side Panel */}
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {/* Location Details */}
          <Card>
            <h4 className="mb-2">📍 Location Details & Asset State</h4>
            {selectedFeeder && (
              <div>
                <strong>{selectedFeeder}</strong>
                {feederData && feederData.find(f => f.node_id === selectedFeeder) && (
                  <div className="mt-2 text-sm">
                    {feederData.find(f => f.node_id === selectedFeeder) && (
                      <>
                        <div>Z-Score: {feederData.find(f => f.node_id === selectedFeeder)!.z.toFixed(2)}</div>
                        <div>Change: {feederData.find(f => f.node_id === selectedFeeder)!.change_pct.toFixed(1)}%</div>
                        <div>Recent: {feederData.find(f => f.node_id === selectedFeeder)!.recent_pct.toFixed(2)}%</div>
                        <div>Flagged: {feederData.find(f => f.node_id === selectedFeeder)!.flagged ? "Yes" : "No"}</div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
            {selectedLine !== null && (
              <div>
                <strong>Transmission line {selectedLine}</strong>
                <p className="text-sm text-muted mt-1">Transmission asset · loading and cascade risk can be inspected in the simulation view.</p>
              </div>
            )}
            {!selectedFeeder && selectedLine === null && (
              <p className="text-muted">Select a corridor line or feeder lead marker.</p>
            )}
          </Card>

          {/* Field Inspection Lead Review */}
          <Expander title="🔎 Field Inspection Lead Review" defaultOpen={false}>
            <div className="grid-3 gap-2 mb-3">
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Search</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Search leads..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Severity</label>
                <select className="form-select" value={severity} onChange={e => setSeverity(e.target.value as any)}>
                  <option value="all">All</option>
                  <option value="high">High ≥0.7</option>
                  <option value="medium">Medium 0.4–0.69</option>
                  <option value="low">Lower {"<"}0.4</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Location</label>
                <select className="form-select" value={locationFilter} onChange={e => setLocationFilter(e.target.value)}>
                  <option value="All locations">All locations</option>
                  {locations.map(loc => <option key={loc} value={loc}>{loc}</option>)}
                </select>
              </div>
            </div>

            {filteredLeads.length > 0 ? (
              <>
                <table className="data-table" style={{ maxHeight: "250px", overflow: "auto", display: "block" }}>
                  <thead>
                    <tr>
                      <th>Rank</th><th>Lead</th><th>Type</th><th>Substation</th><th>Score</th><th>Confidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLeads.slice(0, 20).map((lead: any, i) => (
                      <tr key={i}>
                        <td>{lead.rank || i + 1}</td>
                        <td className="font-mono">{lead.consumer_ref || lead.lead_id}</td>
                        <td>{lead.lead_type || "consumer"}</td>
                        <td>{lead.substation}</td>
                        <td>{lead.score?.toFixed(3) || "-"}</td>
                        <td>{lead.confidence || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="mt-3">
                  <label className="form-label">Review Lead</label>
                  <select className="form-select">
                    {filteredLeads.map((lead: any) => (
                      <option key={lead.lead_id || lead.consumer_ref} value={lead.lead_id || lead.consumer_ref}>
                        {lead.consumer_ref || lead.lead_id} (score: {lead.score?.toFixed(3)})
                      </option>
                    ))}
                  </select>
                  <div className="grid-2 gap-2 mt-2">
                    <Button variant="primary" size="sm" fullWidth>✅ Acknowledge</Button>
                    <Button variant="secondary" size="sm" fullWidth>📝 Mark Reviewed</Button>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-muted">No leads match the current filters.</p>
            )}
          </Expander>

          {/* Theft Injection Panel */}
          <TheftInjectionForm
            feederSummary={feederData}
            onInject={() => {}}
            loading={false}
          />
        </div>
      </div>

      {/* Feeder Anomaly Analytics */}
      <Expander title="📈 Feeder Anomaly Analytics" defaultOpen={false}>
        {feederData && feederData.length > 0 ? (
          <FeederAnomalyBar
            data={feederData}
            onBarClick={handleFeederSelect}
            height={360}
          />
        ) : (
          <p className="text-muted">No feeder summary artifact is available.</p>
        )}
      </Expander>
    </div>
  );
}