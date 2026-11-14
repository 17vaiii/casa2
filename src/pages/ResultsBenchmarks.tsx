// src/pages/ResultsBenchmarks.tsx
import { Card, MetricCard, Alert } from "@components/ui";
import { useMitigationMetricsData, useTheftMetricsData, useCascadeMLMetricsData } from "@hooks/useStaticData";

export function ResultsBenchmarks() {
  const mitigationMetrics = useMitigationMetricsData();
  const theftMetrics = useTheftMetricsData();
  const cascadeMetrics = useCascadeMLMetricsData();

  return (
    <div className="page-content">
      <div className="header">
        <div className="ribbon">
          <div className="ribbon-left">
            <span className="live-dot" aria-hidden="true"></span>
            <span style={{ fontWeight: 700, fontSize: "0.86rem", color: "#f8fafc" }}>
              Grid Study Results & Performance Benchmarks
            </span>
          </div>
        </div>
      </div>

      {/* Mitigation Performance */}
      {mitigationMetrics && (
        <Card className="mb-4">
          <h3 className="mb-3">🛡️ Remedial Action Performance</h3>
          <p className="text-sm text-muted mb-4">
            Benchmark metrics comparing unmitigated outages, heuristic redispatch, and verified MILP optimization across operating seasons.
          </p>

          <div className="overflow-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Season</th>
                  <th>Events</th>
                  <th>Need Action</th>
                  <th>No Action %</th>
                  <th>Greedy %</th>
                  <th>Optimizer %</th>
                  <th>Verified %</th>
                </tr>
              </thead>
              <tbody>
                {mitigationMetrics.mitigation.map((row: any, i: number) => (
                  <tr key={i}>
                    <td>{row.season.replace("_", " ").title()}</td>
                    <td>{row.events}</td>
                    <td>{row.needing_mitigation}</td>
                    <td>{row.before_mean_lost_pct?.toFixed(2) || "N/A"}</td>
                    <td>{row.greedy_mean_lost_pct?.toFixed(2) || "N/A"}</td>
                    <td>{row.opt_mean_lost_pct?.toFixed(2) || "N/A"}</td>
                    <td>{row.opt_pass_rate ? (row.opt_pass_rate * 100).toFixed(0) + "%" : "N/A"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {mitigationMetrics.retrieval?.warm_start && (
            <Alert variant="info" className="mt-3">
              ⚡ Case-Based Warm Start: <strong>{mitigationMetrics.retrieval.warm_start.speedup.toFixed(1)}x faster</strong> than cold optimization,
              pass rate <strong>{(mitigationMetrics.retrieval.warm_start.warm_pass_rate * 100).toFixed(0)}%</strong>
              (cold {(mitigationMetrics.retrieval.warm_start.cold_pass_rate * 100).toFixed(0)}%).
            </Alert>
          )}

          {mitigationMetrics.theft_aware_mitigation?.status === "ok" && (
            <div className="mt-3 p-3" style={{ background: "#0c1626", borderRadius: "8px" }}>
              <strong>Theft-Aware Mitigation ({mitigationMetrics.theft_aware_mitigation.season}):</strong>
              <p className="mt-1">
                True hidden load: <strong>{mitigationMetrics.theft_aware_mitigation.true_hidden_mw.toFixed(1)} MW</strong>
              </p>
              <p>
                SCADA-only plans verified on truth: <strong>{mitigationMetrics.theft_aware_mitigation.scada_plans_verified_on_truth} of {mitigationMetrics.theft_aware_mitigation.events_needing_mitigation_on_truth}</strong>
              </p>
              <p>
                Theft-aware plans verified on truth: <strong>{mitigationMetrics.theft_aware_mitigation.aware_plans_verified_on_truth} of {mitigationMetrics.theft_aware_mitigation.events_needing_mitigation_on_truth}</strong>
              </p>
            </div>
          )}
        </Card>
      )}

      {/* Theft Model Metrics */}
      {theftMetrics && (
        <Card className="mb-4">
          <h3 className="mb-3">🔍 Theft Detection Model Performance</h3>
          <div className="grid-4 gap-3 mb-4">
            <MetricCard label="Fusion PR-AUC" value={theftMetrics.fusion?.pr_auc?.toFixed(3) || "N/A"} />
            <MetricCard label="ECE (Calibration)" value={theftMetrics.fusion?.ece?.toFixed(4) || "N/A"} />
            <MetricCard label="Conformal Coverage" value={theftMetrics.fusion?.conformal_coverage ? (theftMetrics.fusion.conformal_coverage * 100).toFixed(1) + "%" : "N/A"} />
            <MetricCard label="Technical Loss Est. Error" value={
              theftMetrics.technical_loss?.split_recent
                ? Math.abs(theftMetrics.technical_loss.split_recent.technical_loss_pct_est - theftMetrics.technical_loss.split_recent.technical_loss_pct_true).toFixed(4) + "%"
                : "N/A"
            } />
          </div>

          <h4 className="mb-2">Fairness Summary</h4>
          <p className="text-sm text-muted">
            Overall FPR: {theftMetrics.fairness?.operating_points?.threshold?.by_group?.[0]?.fpr ? (theftMetrics.fairness.operating_points.threshold.by_group[0].fpr * 100).toFixed(2) + "%" : "N/A"} ·
            Disparity ratios reported in dashboard.
          </p>
        </Card>
      )}

      {/* Cascade ML Metrics */}
      {cascadeMetrics && (
        <Card>
          <h3 className="mb-3">⚡ Cascade GNN Performance</h3>
          <div className="grid-4 gap-3">
            <MetricCard label="Test AUC" value={cascadeMetrics.test_auc?.toFixed(3) || "N/A"} />
            <MetricCard label="Conformal Coverage" value={cascadeMetrics.conformal_coverage ? (cascadeMetrics.conformal_coverage * 100).toFixed(1) + "%" : "N/A"} />
            <MetricCard label="Temperature" value={cascadeMetrics.temperature?.toFixed(4) || "N/A"} />
            <MetricCard label="Model Version" value="cascade_gnn_v1" />
          </div>
        </Card>
      )}

      {/* Fallback Reference Table */}
      <Card className="mt-4">
        <details className="expander">
          <summary>📋 Shared Results Reference</summary>
          <div className="expander-content">
            <pre className="text-sm text-muted overflow-auto" style={{ maxHeight: "400px" }}>
{`CascadeGuard Results Summary
==============================

MITIGATION PERFORMANCE (P5)
- Post-Monsoon: 100% → 0.71% load lost (verified)
- Summer: 42.9% → 29.7% load lost (verified)
- Monsoon: 0% loss (no action needed)
- Warm Start: 5.3x speedup, 100% pass rate
- Theft-Aware: 22/22 verified vs 0/22 SCADA-only (Monsoon)

THEFT DETECTION (P4)
- Fusion PR-AUC: 0.72 (vs 0.39 baseline)
- ECE: 0.0055
- Conformal Coverage: 88.6%
- Technical Loss Est. Error: 0.01%
- Inspection Recovery: 105,869 kWh in 40 visits
- False Positive Rate: 0.10% overall

CASCADE PREDICTION (P3)
- Test AUC: ~0.90
- Conformal Coverage: 90%
- Temperature: ~1.0`}
            </pre>
          </div>
        </details>
      </Card>
    </div>
  );
}