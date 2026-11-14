// src/pages/LossTheftAnalytics.tsx
import { useState } from "react";
import { PageLayout } from "@components/layout";
import {
  FeederHeatmap,
  EnergySplitPie,
  InspectionStrategyBar,
} from "@components/charts";
import { Card, MetricCard, Badge, Alert, Expander } from "@components/ui";
import {
  useFeederHeatmapData,
  useNTLRatiosData,
  useTheftMetricsData,
  useInspectionStrategiesData,
  useInspectionLeadsData,
} from "@hooks/useStaticData";
import type { FeederHeatmapRow, NTLRatioRow, InspectionStrategyRow } from "@api/types";

export function LossTheftAnalytics() {
  const [hideIds, setHideIds] = useState(true);
  const [selectedLead, setSelectedLead] = useState<string | null>(null);

  const heatmapData = useFeederHeatmapData();
  const ntlRatios = useNTLRatiosData();
  const theftMetrics = useTheftMetricsData();
  const strategies = useInspectionStrategiesData();
  const leads = useInspectionLeadsData();

  const split = theftMetrics?.technical_loss?.split_recent;
  const inputMwh = split?.input_mwh || 0;
  const meteredMwh = split?.metered_mwh || 0;
  const techLossPct = split?.technical_loss_pct_est || 0;
  const ntlPct = split?.ntl_pct_est || 0;
  const techLossMwh = inputMwh * techLossPct / 100;
  const ntlMwh = inputMwh * ntlPct / 100;

  const hashId = (id: string) => {
    let hash = 0;
    for (let i = 0; i < id.length; i++) {
      hash = ((hash << 5) - hash) + id.charCodeAt(i);
      hash |= 0;
    }
    return "C" + Math.abs(hash).toString().padStart(7, "0");
  };

  const formatLead = (lead: any) =>
    hideIds && lead.lead_type === "consumer" ? hashId(lead.lead_id) : lead.lead_id;

  return (
    <div className="page-content">
      <div className="header">
        <div className="ribbon">
          <div className="ribbon-left">
            <span className="live-dot" aria-hidden="true"></span>
            <span style={{ fontWeight: 700, fontSize: "0.86rem", color: "#f8fafc" }}>
              Loss & Theft Analytics
            </span>
            <span className="pill">Simulated Data</span>
          </div>
        </div>
      </div>

      <Alert variant="info" className="mb-4">
        Scores are leads for field inspection, never evidence of theft. Consumer IDs are synthetic pseudonyms.
      </Alert>

      {/* Top Metrics */}
      <div className="grid-4 gap-3 mb-4">
        <MetricCard label="Feeder Input (Scoring Window)" value={`${inputMwh.toLocaleString()} MWh`} />
        <MetricCard
          label="Technical Loss (Est.)"
          value={`${techLossPct.toFixed(2)}%`}
        />
        <MetricCard
          label="Unexplained Residual"
          value={`${ntlPct.toFixed(2)}%`}
        />
        <MetricCard
          label="Corridor Transmission Loss"
          value={`${theftMetrics?.technical_loss?.corridor?.transmission_loss_pct?.toFixed(2) || 0}%`}
        />
      </div>

      <div className="grid-2 gap-4 mb-4" style={{ gridTemplateColumns: "3fr 2fr" }}>
        {/* Heatmap */}
        <Card>
          <h3 className="mb-3">Unexplained Loss by Feeder and Week</h3>
          {heatmapData && heatmapData.length > 0 ? (
            <FeederHeatmap data={heatmapData} height={520} />
          ) : (
            <p className="text-muted">No heatmap data available.</p>
          )}
        </Card>

        {/* Right Column */}
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <Card>
            <h3 className="mb-3">Where Feeder Energy Went</h3>
            <EnergySplitPie
              meteredMwh={meteredMwh}
              technicalLossMwh={techLossMwh}
              ntlMwh={ntlMwh}
              height={300}
            />
          </Card>

          <Card>
            <h3 className="mb-3">Suspected Hidden Load by Substation</h3>
            {ntlRatios && ntlRatios.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Substation</th>
                    <th>Est. NTL %</th>
                    <th>True NTL %</th>
                  </tr>
                </thead>
                <tbody>
                  {ntlRatios.map((row, i) => (
                    <tr key={i}>
                      <td>{row.substation}</td>
                      <td>{(row.est_ntl_ratio * 100).toFixed(2)}%</td>
                      <td>{(row.true_ntl_ratio * 100).toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-muted">No NTL ratio data available.</p>
            )}
          </Card>
        </div>
      </div>

      {/* Ranked Inspection List */}
      <Card className="mb-4">
        <div className="flex items-center justify-between mb-3">
          <h3>Ranked Inspection List</h3>
          <label className="toggle">
            <input
              type="checkbox"
              checked={hideIds}
              onChange={e => setHideIds(e.target.checked)}
            />
            <span className="toggle-slider"></span>
            <span className="toggle-label">Hash consumer IDs</span>
          </label>
        </div>

        {leads && leads.length > 0 ? (
          <>
            <table className="data-table" style={{ maxHeight: "320px", overflow: "auto", display: "block" }}>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Lead</th>
                  <th>Type</th>
                  <th>Substation</th>
                  <th>DT</th>
                  <th>Score</th>
                  <th>Interval</th>
                  <th>Confidence</th>
                  <th>kWh at Stake</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead: any) => (
                  <tr key={lead.rank} style={{ cursor: "pointer" }} onClick={() => setSelectedLead(formatLead(lead))}>
                    <td>{lead.rank}</td>
                    <td className="font-mono">{formatLead(lead)}</td>
                    <td>{lead.lead_type}</td>
                    <td>{lead.substation}</td>
                    <td>{lead.dt_id}</td>
                    <td>{lead.score?.toFixed(3) || "-"}</td>
                    <td>{lead.score_interval ? `${lead.score_interval[0].toFixed(2)}-${lead.score_interval[1].toFixed(2)}` : "-"}</td>
                    <td>{lead.confidence}</td>
                    <td>{lead.expected_kwh_at_stake?.toLocaleString() || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {selectedLead && leads.find((l: any) => formatLead(l) === selectedLead) && (
              <div className="mt-4 p-3" style={{ background: "#0c1626", borderRadius: "8px" }}>
                <h4 className="mb-2">Lead Details</h4>
                {(leads.find((l: any) => formatLead(l) === selectedLead) || {}).summary && (
                  <Alert variant="info" className="mb-3">
                    {(leads.find((l: any) => formatLead(l) === selectedLead)).summary}
                  </Alert>
                )}
                <strong>Reason Codes:</strong>
                <ul className="mt-2 space-y-1">
                  {(leads.find((l: any) => formatLead(l) === selectedLead)?.reason_codes || []).map((rc: any, i: number) => (
                    <li key={i} className="text-sm flex items-center gap-2">
                      <Badge variant={rc.kind === "supporting" ? "success" : "danger"}>
                        {rc.kind === "supporting" ? "➕" : "➖"}
                      </Badge>
                      <strong>{rc.code}</strong> - {rc.text}
                    </li>
                  ))}
                </ul>
                {(leads.find((l: any) => formatLead(l) === selectedLead)?.similar_cases || []).length > 0 && (
                  <div className="mt-3 text-sm text-muted">
                    Similar cases:
                    {(leads.find((l: any) => formatLead(l) === selectedLead).similar_cases).map((s: any, i: number) => (
                      <span key={i} className="mx-1">{hideIds ? hashId(s.case_id) : s.case_id} ({s.outcome}, {s.similarity.toFixed(2)})</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-muted">No inspection leads available. Run the P4 theft pipeline first.</p>
        )}
      </Card>

      {/* Inspection Strategy Comparison */}
      {strategies && strategies.length > 0 && (
        <Card className="mb-4">
          <h3 className="mb-3">Energy Recovered by Inspection Strategy</h3>
          <InspectionStrategyBar data={strategies} height={320} />
        </Card>
      )}

      {/* Fairness Audit */}
      {theftMetrics?.fairness?.operating_points?.threshold && (
        <Card>
          <h3 className="mb-3">False-Positive Audit (Threshold 0.5)</h3>
          <table className="data-table">
            <thead>
              <tr>
                <th>Group By</th>
                <th>Group</th>
                <th>N</th>
                <th>Positives</th>
                <th>Flag Rate</th>
                <th>FPR</th>
                <th>Precision</th>
              </tr>
            </thead>
            <tbody>
              {theftMetrics.fairness.operating_points.threshold.by_group.map((row: any, i: number) => (
                <tr key={i}>
                  <td>{row.group_by}</td>
                  <td>{row.group}</td>
                  <td>{row.n}</td>
                  <td>{row.positives}</td>
                  <td>{row.flag_rate.toFixed(3)}</td>
                  <td>{row.fpr.toFixed(4)}</td>
                  <td>{row.precision.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-sm text-muted mt-2">
            FPR disparity ratios: {JSON.stringify(theftMetrics.fairness.operating_points.threshold.fpr_disparity_ratio)}
          </p>
        </Card>
      )}
    </div>
  );
}