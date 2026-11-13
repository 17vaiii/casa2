import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  useFeederHeatmap,
  useInspectionStrategies,
  useStaticInspectionLeads,
  useSubstationNtl,
  useTheftMetrics,
} from '../api/staticData';
import { PlotlyDark } from '../components/Charts/PlotlyDark';
import { AdvisoryBanner } from '../components/Layout/AdvisoryBanner';
import { RibbonHeader } from '../components/Layout/RibbonHeader';

export const LossTheftPage: React.FC = () => {
  const { data: heatmapRows = [] } = useFeederHeatmap();
  const { data: ntlRows = [] } = useSubstationNtl();
  const { data: leads = [] } = useStaticInspectionLeads();
  const { data: strategies = [] } = useInspectionStrategies();
  const { data: theftMetrics } = useTheftMetrics();
  const [expandedLead, setExpandedLead] = useState<string | null>(null);

  const split = theftMetrics?.technical_loss?.split_recent;
  const meteredPct = split?.metered_pct ?? 84.2;
  const techLossPct = split?.technical_loss_pct ?? 7.4;
  const residualPct = split?.unexplained_residual_pct ?? 8.4;
  const txLossPct = split?.corridor_tx_loss_pct ?? 3.1;
  const feederInput = split?.feeder_input_mwh ?? 14820;

  const heatmapMatrix = useMemo(() => {
    if (heatmapRows.length === 0) return { x: [], y: [], z: [] as number[][] };
    const weekCols = Object.keys(heatmapRows[0]).filter((k) => k !== 'node_id');
    return {
      x: weekCols,
      y: heatmapRows.map((r) => r.node_id),
      z: heatmapRows.map((r) => weekCols.map((w) => Number(r[w] ?? 0))),
    };
  }, [heatmapRows]);

  const fprEntries = Object.entries(theftMetrics?.fairness?.fpr_by_group ?? {});

  return (
    <div>
      <RibbonHeader
        title="Loss & Theft Analytics (P4 Fusion)"
        subtitle="Technical Loss Disaggregation · Feeder Residual Balance · Conformal Inspection Ranking"
        metadata={['Model: theft_fusion_v1.2', 'Privacy: Hashed Consumer Refs Only']}
      />

      <AdvisoryBanner message="Privacy & Advisory Notice: Consumer identifiers are cryptographically hashed (consumer_ref). Leads require human field inspection before enforcement." />

      {/* Top Metrics */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="cg-metric-card">
          <div className="cg-metric-label">Feeder Input</div>
          <div className="cg-metric-value">{feederInput.toLocaleString()} MWh</div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Technical Loss</div>
          <div className="cg-metric-value" style={{ color: 'var(--accent-cyan)' }}>
            {techLossPct.toFixed(2)}%
          </div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Unexplained Residual</div>
          <div className="cg-metric-value" style={{ color: 'var(--accent-rose)' }}>
            {residualPct.toFixed(2)}%
          </div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Corridor Tx Loss</div>
          <div className="cg-metric-value" style={{ color: 'var(--accent-amber)' }}>
            {txLossPct.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Heatmap + Energy Split Pie */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="cg-surface lg:col-span-7">
          <div className="cg-metric-label">Feeder Residual Heatmap (Weekly Residual %)</div>
          <PlotlyDark
            height={360}
            data={[
              {
                type: 'heatmap',
                x: heatmapMatrix.x,
                y: heatmapMatrix.y,
                z: heatmapMatrix.z,
                colorscale: 'OrRd',
                colorbar: { title: { text: 'Res %' } },
              },
            ]}
            layout={{ margin: { l: 95, r: 20, t: 16, b: 48 } }}
          />
        </div>

        <div className="cg-surface lg:col-span-5">
          <div className="cg-metric-label">Corridor Energy Split</div>
          <PlotlyDark
            height={360}
            data={[
              {
                type: 'pie',
                hole: 0.52,
                labels: ['Metered Consumption', 'Technical Loss (Est.)', 'Suspected NTL'],
                values: [meteredPct, techLossPct, residualPct],
                marker: { colors: ['#10b981', '#38bdf8', '#fb7185'] },
                textinfo: 'label+percent',
              },
            ]}
            layout={{ margin: { l: 20, r: 20, t: 20, b: 20 }, showlegend: true }}
          />
        </div>
      </div>

      {/* Hidden Load by Substation + Inspection Strategy Comparison */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="cg-surface lg:col-span-5">
          <div className="cg-metric-label">Hidden Load by Substation (Est % vs True %)</div>
          <table className="mt-2.5 w-full border-collapse text-xs">
            <thead>
              <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                <th className="px-2 py-2 text-left font-semibold">Substation</th>
                <th className="px-2 py-2 text-right font-semibold">Estimated NTL %</th>
                <th className="px-2 py-2 text-right font-semibold">True NTL % (Synthetic)</th>
              </tr>
            </thead>
            <tbody>
              {ntlRows.map((row) => (
                <tr key={row.substation} style={{ borderBottom: '1px solid rgba(148,163,184,0.08)' }}>
                  <td className="cg-mono px-2 py-2.5">{row.substation}</td>
                  <td className="cg-mono px-2 py-2.5 text-right" style={{ color: 'var(--accent-cyan)' }}>
                    {(row.est_ntl_ratio * 100).toFixed(2)}%
                  </td>
                  <td className="cg-mono px-2 py-2.5 text-right" style={{ color: 'var(--accent-amber)' }}>
                    {(row.true_ntl_ratio * 100).toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="cg-surface lg:col-span-7">
          <div className="cg-metric-label">Inspection Strategy Comparison (Recovered kWh vs Hits)</div>
          <PlotlyDark
            height={280}
            data={[
              {
                type: 'bar',
                name: 'Recovered kWh',
                x: strategies.map((s) => s.strategy),
                y: strategies.map((s) => s.recovered_kwh),
                marker: { color: '#38bdf8' },
              },
              {
                type: 'bar',
                name: 'Hits (×1000)',
                x: strategies.map((s) => s.strategy),
                y: strategies.map((s) => s.hits * 1000),
                marker: { color: '#10b981' },
              },
            ]}
            layout={{ barmode: 'group', margin: { l: 58, r: 20, t: 18, b: 48 } }}
          />
        </div>
      </div>

      {/* Ranked Inspection List + Fairness Audit */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="cg-surface lg:col-span-8">
          <div className="cg-metric-label">Ranked Inspection Leads (Conformal Intervals &amp; Reason Codes)</div>
          <div className="mt-2 divide-y divide-slate-800/70">
            {leads.slice(0, 25).map((lead) => {
              const hashedRef = lead.consumer_ref ?? lead.lead_id ?? `HASH-${lead.rank}`;
              const isOpen = expandedLead === hashedRef;
              return (
                <div key={hashedRef} className="py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedLead(isOpen ? null : hashedRef)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 bg-transparent p-0 text-left text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown size={14} color="#94a3b8" />
                      ) : (
                        <ChevronRight size={14} color="#94a3b8" />
                      )}
                      <span className="cg-mono" style={{ color: 'var(--accent-cyan)' }}>
                        #{lead.rank}
                      </span>
                      <span className="cg-mono font-bold" style={{ color: 'var(--text-primary)' }}>
                        {hashedRef}
                      </span>
                      {lead.feeder_id && (
                        <span className="cg-mono" style={{ color: 'var(--text-muted)' }}>
                          · {lead.feeder_id}
                        </span>
                      )}
                    </div>
                    <div className="cg-mono flex items-center gap-3">
                      <span style={{ color: 'var(--text-primary)' }}>
                        {lead.score.toFixed(3)}{' '}
                        {lead.score_interval && (
                          <span style={{ color: 'var(--text-muted)' }}>
                            [{lead.score_interval[0].toFixed(2)}–{lead.score_interval[1].toFixed(2)}]
                          </span>
                        )}
                      </span>
                      <span
                        className="font-semibold"
                        style={{
                          color:
                            lead.confidence === 'high'
                              ? 'var(--accent-rose)'
                              : lead.confidence === 'medium'
                              ? 'var(--accent-amber)'
                              : 'var(--accent-cyan)',
                        }}
                      >
                        {lead.confidence.toUpperCase()}
                      </span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-2.5 pl-6 text-xs">
                      {lead.reason_codes?.map((rc, idx) => (
                        <div key={idx} className="mb-1 leading-relaxed">
                          <span
                            className="cg-mono mr-2 font-semibold"
                            style={{
                              color: rc.kind === 'supporting' ? 'var(--accent-rose)' : 'var(--accent-emerald)',
                            }}
                          >
                            [{rc.code}]
                          </span>
                          <span style={{ color: 'var(--text-secondary)' }}>{rc.text}</span>
                        </div>
                      ))}
                      {lead.similar_cases && lead.similar_cases.length > 0 && (
                        <div className="cg-mono mt-1.5" style={{ color: 'var(--text-muted)' }}>
                          Similar Past Cases:{' '}
                          {lead.similar_cases
                            .map((sc) => `${sc.case_id} (${sc.outcome ?? 'verified'})`)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="cg-surface lg:col-span-4">
          <div className="cg-metric-label">
            Fairness Audit (FPR @ Threshold {theftMetrics?.fairness?.threshold ?? 0.5})
          </div>
          <PlotlyDark
            height={280}
            data={[
              {
                type: 'bar',
                x: fprEntries.map(([g]) => g),
                y: fprEntries.map(([, v]) => v * 100),
                marker: { color: ['#38bdf8', '#a78bfa', '#10b981'] },
              },
            ]}
            layout={{
              margin: { l: 48, r: 16, t: 18, b: 48 },
              yaxis: { title: { text: 'False Positive Rate (%)' } },
            }}
          />
        </div>
      </div>
    </div>
  );
};
