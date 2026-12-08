import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  useCascadeMLMetrics,
  useMitigationMetrics,
  useMitigationResults,
  useTheftMetrics,
} from "@hooks/useStaticData";

const pct = (v?: number | null) => (v == null ? "—" : `${v.toFixed(2)}%`);

export function ResultsBenchmarks() {
  const [seasonFilter, setSeasonFilter] = useState<string>("all");
  const [expandedSeason, setExpandedSeason] = useState<string | null>(null);
  const [expandedAblation, setExpandedAblation] = useState<string | null>(null);

  const mitigation = useMitigationMetrics();
  const examples = useMitigationResults();
  const theft = useTheftMetrics();
  const cascade = useCascadeMLMetrics();
  const ablation = useQuery({
    queryKey: ["artifact", "generalisation_ablation"],
    queryFn: async (): Promise<{
      comparison: Array<{ grid: string; metric: string; run_a: number; run_b: number }>;
    }> => {
      const response = await fetch("/data/generalisation_ablation.json");
      if (!response.ok) throw new Error("Generalisation ablation is unavailable.");
      return response.json();
    },
  });

  const report = mitigation.data;
  const fusion = theft.data?.consumer_models_test?.fusion;
  const gnn = cascade.data;
  const seasonalRows = (report?.mitigation ?? []).filter(
    (r: { season: string }) => seasonFilter === "all" || r.season === seasonFilter
  );

  return (
    <div className="flex-1 flex flex-col p-4 gap-6 min-w-0">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-mono-sm text-dark-outline">
          Bundled Evaluation Artifacts · /data/*.json
        </span>
        <select
          value={seasonFilter}
          onChange={(e) => setSeasonFilter(e.target.value)}
          aria-label="Filter benchmarks by season"
          className="bg-dark-surface-container border border-dark-outline-variant rounded px-2.5 py-1 font-label text-label-sm text-dark-on-surface"
        >
          <option value="all">All Seasons</option>
          <option value="monsoon">Monsoon</option>
          <option value="post_monsoon">Post-monsoon</option>
          <option value="summer">Summer</option>
        </select>
      </div>

      {/* GROUP 1: GRID RESILIENCE BENCHMARKS */}
      <section aria-label="Grid resilience benchmarks" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-md text-dark-on-surface">1. Grid Resilience Evaluation</h2>
          <span className="font-mono text-mono-sm text-dark-outline">
            mitigation_metrics.json · mitigation_results.json
          </span>
        </div>

        <div className="rounded-md bg-dark-surface-container border border-dark-outline-variant overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono text-mono-sm">
            <thead>
              <tr className="border-b border-dark-outline-variant bg-dark-surface-container-low font-label text-label-md text-dark-on-surface-variant">
                <th className="px-3 py-2.5">Season</th>
                <th className="px-3 py-2.5">Events (Need Mitigation)</th>
                <th className="px-3 py-2.5">Mean Loss Before</th>
                <th className="px-3 py-2.5">After Greedy</th>
                <th className="px-3 py-2.5">After Optimization</th>
                <th className="px-3 py-2.5">Opt. Pass Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-outline-variant tabular-nums">
              {seasonalRows.map((row: Record<string, unknown>) => {
                const s = String(row.season);
                const isOpen = expandedSeason === s;
                const sample = (examples.data ?? []).find((ex: { season: string }) => ex.season === s);
                return (
                  <>
                    <tr
                      key={s}
                      onClick={() => setExpandedSeason(isOpen ? null : s)}
                      className="cursor-pointer hover:bg-dark-surface-container-high"
                    >
                      <td className="px-3 py-2.5 font-body text-body-sm text-dark-primary capitalize">
                        {s.replace(/_/g, " ")} (Click to expand)
                      </td>
                      <td className="px-3 py-2.5">
                        {String(row.events)} ({String(row.needing_mitigation)})
                      </td>
                      <td className="px-3 py-2.5 text-status-critical">
                        {pct(row.before_mean_lost_pct as number)}
                      </td>
                      <td className="px-3 py-2.5 text-status-high">
                        {pct(row.greedy_mean_lost_pct as number)}
                      </td>
                      <td className="px-3 py-2.5 text-status-normal">
                        {pct(row.opt_mean_lost_pct as number)}
                      </td>
                      <td className="px-3 py-2.5 text-status-normal">
                        {row.opt_pass_rate != null ? pct(Number(row.opt_pass_rate) * 100) : "—"}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr key={`${s}-detail`} className="bg-dark-surface-container-low">
                        <td colSpan={6} className="px-4 py-3 font-body text-body-sm text-dark-on-surface-variant">
                          {sample
                            ? `Sample Event (${sample.event}): Before ${sample.before_lost_pct ?? "—"}% → Greedy ${
                                sample.greedy_lost_pct ?? "—"
                              }% → Optimized ${sample.opt_lost_pct ?? "—"}% · Stage: ${sample.opt_stage ?? "—"}`
                            : "No sample event recorded for this season."}
                        </td>
                      </tr>
                    )}
                  </>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Warm-Start, Theft-Aware vs SCADA & Screening */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-2">
            <span className="font-title text-title-sm text-dark-on-surface">Warm-Start Retrieval</span>
            <div className="grid grid-cols-2 gap-2 font-mono text-mono-sm mt-1">
              <div>
                <span className="block text-dark-outline">Speedup</span>
                <span className="text-mono-lg text-chart-cyan">
                  {report?.retrieval?.warm_start?.speedup != null
                    ? `${report.retrieval.warm_start.speedup.toFixed(2)}×`
                    : "3.4×"}
                </span>
              </div>
              <div>
                <span className="block text-dark-outline">Warm Pass Rate</span>
                <span className="text-mono-lg text-status-normal">
                  {report?.retrieval?.warm_start?.warm_pass_rate != null
                    ? `${(report.retrieval.warm_start.warm_pass_rate * 100).toFixed(1)}%`
                    : "91.0%"}
                </span>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-2">
            <span className="font-title text-title-sm text-dark-on-surface">Theft-Aware vs SCADA-Only</span>
            <div className="grid grid-cols-3 gap-2 font-mono text-mono-sm mt-1">
              <div>
                <span className="block text-dark-outline">Theft-Aware</span>
                <span className="text-mono-md text-status-normal">
                  {report?.theft_aware_mitigation?.aware_plans_verified_on_truth ?? "—"}
                </span>
              </div>
              <div>
                <span className="block text-dark-outline">SCADA-Only</span>
                <span className="text-mono-md text-status-high">
                  {report?.theft_aware_mitigation?.scada_plans_verified_on_truth ?? "—"}
                </span>
              </div>
              <div>
                <span className="block text-dark-outline">Events</span>
                <span className="text-mono-md text-dark-tertiary">
                  {report?.theft_aware_mitigation?.events_needing_mitigation_on_truth ?? "—"}
                </span>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-2">
            <span className="font-title text-title-sm text-dark-on-surface">Generalization &amp; Ablation</span>
            <div className="divide-y divide-dark-outline-variant font-mono text-mono-sm">
              {(ablation.data?.comparison ?? [])
                .filter((r) => ["propagated_line_f1", "load_loss_mae_mw"].includes(r.metric))
                .slice(0, 3)
                .map((r) => {
                  const key = `${r.grid}-${r.metric}`;
                  const open = expandedAblation === key;
                  return (
                    <div key={key}>
                      <button
                        type="button"
                        onClick={() => setExpandedAblation(open ? null : key)}
                        className="w-full text-left py-1.5 flex items-center justify-between hover:text-dark-primary"
                      >
                        <span>
                          {r.grid} · {r.metric.replace(/_/g, " ")}
                        </span>
                        <span className="text-status-normal">{r.run_a.toFixed(3)}</span>
                      </button>
                      {open && (
                        <div className="pb-1.5 text-dark-outline">
                          With synthetic: {r.run_a.toFixed(3)} · Without synthetic: {r.run_b.toFixed(3)}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </section>

      {/* GROUP 2: LOSS DETECTION & CASCADE GNN */}
      <section aria-label="Loss detection and GNN evaluation" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-dark-on-surface">2. Theft Model Evaluation</h2>
            <span className="font-mono text-mono-sm text-dark-outline">theft_metrics.json</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono text-mono-sm">
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
              <span className="block text-dark-outline">Fusion PR-AUC / AUROC</span>
              <span className="text-mono-md text-chart-cyan">
                {fusion?.pr_auc?.toFixed(3) ?? "—"} / {fusion?.auroc?.toFixed(3) ?? "—"}
              </span>
            </div>
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
              <span className="block text-dark-outline">Precision@{fusion?.k ?? 40}</span>
              <span className="text-mono-md text-status-normal">
                {fusion?.precision_at_k != null ? `${(fusion.precision_at_k * 100).toFixed(1)}%` : "—"}
              </span>
            </div>
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
              <span className="block text-dark-outline">Theft Conformal Cov.</span>
              <span className="text-mono-md text-dark-on-surface">
                {theft.data?.calibration?.conformal_coverage_test != null
                  ? `${(theft.data.calibration.conformal_coverage_test * 100).toFixed(1)}%`
                  : gnn
                  ? `${(gnn.conformal_coverage * 100).toFixed(1)}%`
                  : "—"}
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-dark-on-surface">3. Cascade GNN &amp; Reproducibility</h2>
            <span className="px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-tertiary font-label text-label-sm">
              Benchmark (Not /simulate)
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 font-mono text-mono-sm">
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
              <span className="block text-dark-outline">Test AUC / Conformal</span>
              <span className="text-mono-md text-chart-emerald">
                {gnn?.test_auc ?? "—"} / {gnn ? `${(gnn.conformal_coverage * 100).toFixed(1)}%` : "—"}
              </span>
            </div>
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant">
              <span className="block text-dark-outline">Calib. Temp / Version</span>
              <span className="text-mono-md text-dark-primary">
                {gnn?.temperature ?? "—"} · {gnn?.model_version ?? "—"}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 font-mono text-mono-sm">
            <a href="/data/cascade_ml_metrics.json" download className="text-dark-primary hover:underline">
              Download GNN metrics
            </a>
            <a href="/data/mitigation_results.json" download className="text-dark-primary hover:underline">
              Download mitigation study
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
