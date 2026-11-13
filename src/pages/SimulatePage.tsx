import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Play,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useMitigate, usePredict, useVerifyAudit } from '../api/client';
import { AdvisoryBanner } from '../components/Layout/AdvisoryBanner';
import { RibbonHeader } from '../components/Layout/RibbonHeader';
import { CorridorMap } from '../components/Map/CorridorMap';
import { SEASON_PROFILES } from '../constants/topology';
import { useRole } from '../context/RoleContext';
import type { MitigateResponse, PredictResponse, Season } from '../types/api';

type CircuitChoice = 'A' | 'B' | 'A+B' | 'none';

interface ScenarioPreset {
  id: string;
  label: string;
  season: Season;
  section: number;
  circuit: CircuitChoice;
  tieLoss: boolean;
  theftAware: boolean;
  intensity: number;
}

const TEST_PRESETS: ScenarioPreset[] = [
  {
    id: 's1',
    label: '1. Post-Monsoon · S0 Ckt A',
    season: 'post_monsoon',
    section: 0,
    circuit: 'A',
    tieLoss: false,
    theftAware: false,
    intensity: 3,
  },
  {
    id: 's2',
    label: '2. Summer · Tie Loss',
    season: 'summer',
    section: 0,
    circuit: 'none',
    tieLoss: true,
    theftAware: false,
    intensity: 3,
  },
  {
    id: 's3',
    label: '3. Monsoon · S10 Ckt A (Base)',
    season: 'monsoon',
    section: 10,
    circuit: 'A',
    tieLoss: false,
    theftAware: false,
    intensity: 3,
  },
  {
    id: 's4',
    label: '4. Monsoon · S10 Ckt A (Theft Lv3)',
    season: 'monsoon',
    section: 10,
    circuit: 'A',
    tieLoss: false,
    theftAware: true,
    intensity: 3,
  },
  {
    id: 's5',
    label: '5. Post-Monsoon · S0 A+B',
    season: 'post_monsoon',
    section: 0,
    circuit: 'A+B',
    tieLoss: false,
    theftAware: false,
    intensity: 3,
  },
];

function buildContingencyLines(section: number, circuit: CircuitChoice): number[] {
  if (circuit === 'none') return [];
  if (circuit === 'A') return [section * 2];
  if (circuit === 'B') return [section * 2 + 1];
  return [section * 2, section * 2 + 1];
}

export const SimulatePage: React.FC = () => {
  const { role } = useRole();

  const [season, setSeason] = useState<Season>('post_monsoon');
  const [section, setSection] = useState<number>(0);
  const [circuit, setCircuit] = useState<CircuitChoice>('A');
  const [tieLoss, setTieLoss] = useState<boolean>(false);
  const [overloadThreshold, setOverloadThreshold] = useState<number>(100);
  const [maxDepth, setMaxDepth] = useState<number>(10);
  const [theftAware, setTheftAware] = useState<boolean>(false);
  const [intensity, setIntensity] = useState<number>(3);
  const [activePreset, setActivePreset] = useState<string>('s1');

  const [mitigateRes, setMitigateRes] = useState<MitigateResponse | null>(null);
  const [predictRes, setPredictRes] = useState<PredictResponse | null>(null);
  const [timelineStep, setTimelineStep] = useState<number>(0);
  const [applyMitigationPreview, setApplyMitigationPreview] = useState<boolean>(false);
  const [auditApproved, setAuditApproved] = useState<boolean>(false);

  const mitigateMut = useMitigate();
  const predictMut = usePredict();
  const verifyAuditMut = useVerifyAudit();
  const didAutoRun = useRef(false);

  const contingencyLines = useMemo(
    () => buildContingencyLines(section, circuit),
    [section, circuit]
  );

  const maxStep = mitigateRes
    ? Math.max(0, ...mitigateRes.before.trip_sequence.map((t) => t.iteration), 1)
    : 0;

  async function runSimulation(override?: Partial<ScenarioPreset>) {
    const effSeason = override?.season ?? season;
    const effSection = override?.section ?? section;
    const effCircuit = override?.circuit ?? circuit;
    const effTieLoss = override?.tieLoss ?? tieLoss;
    const effTheftAware = override?.theftAware ?? theftAware;
    const effIntensity = override?.intensity ?? intensity;
    const lines = buildContingencyLines(effSection, effCircuit);

    setApplyMitigationPreview(false);
    setAuditApproved(false);

    const snapshot = {
      season: effSeason,
      contingency_lines: lines,
      tie_loss: effTieLoss,
      overload_threshold_pct: overloadThreshold,
      max_depth: maxDepth,
      theft_aware: effTheftAware,
      intensity: effTheftAware ? effIntensity : 0,
    };

    const [mRes, pRes] = await Promise.all([
      mitigateMut.mutateAsync({
        snapshot,
        options: { brief: true, include_similar: true },
      }),
      predictMut.mutateAsync({
        snapshot,
        options: { explain: true },
      }),
    ]);

    setMitigateRes(mRes);
    setPredictRes(pRes);
    const finalIter = Math.max(0, ...mRes.before.trip_sequence.map((t) => t.iteration), 0);
    setTimelineStep(finalIter);
  }

  useEffect(() => {
    if (didAutoRun.current) return;
    didAutoRun.current = true;
    void runSimulation(TEST_PRESETS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applyPreset(preset: ScenarioPreset) {
    setActivePreset(preset.id);
    setSeason(preset.season);
    setSection(preset.section);
    setCircuit(preset.circuit);
    setTieLoss(preset.tieLoss);
    setTheftAware(preset.theftAware);
    setIntensity(preset.intensity);
    void runSimulation(preset);
  }

  const { lineLoading, trippedLines } = useMemo(() => {
    const loading: Record<number, number> = {};
    const tripped = new Set<number>();

    const seasonBase = SEASON_PROFILES[season].loadMult * 54;
    for (let i = 0; i < 76; i++) {
      loading[i] = seasonBase + ((i % 5) - 2) * 3;
    }

    if (predictRes) {
      Object.entries(predictRes.line_failure_probabilities).forEach(([key, prob]) => {
        const idx = Number(key.replace('line_', ''));
        if (!Number.isNaN(idx)) {
          loading[idx] = Math.max(loading[idx] ?? 45, 48 + prob * 58);
        }
      });
    }

    if (applyMitigationPreview && mitigateRes?.recommendation) {
      const cap = mitigateRes.recommendation.max_loading_pct || 74;
      for (let i = 0; i < 76; i++) {
        loading[i] = Math.min(loading[i], cap);
      }
      contingencyLines.forEach((l) => tripped.add(l));
      return { lineLoading: loading, trippedLines: tripped };
    }

    contingencyLines.forEach((l) => tripped.add(l));

    if (mitigateRes) {
      mitigateRes.before.trip_sequence.forEach((step) => {
        if (step.iteration <= timelineStep) {
          tripped.add(step.line_idx);
        }
        if (step.loading_pct !== undefined) {
          loading[step.line_idx] = step.loading_pct;
        }
      });
    }

    return { lineLoading: loading, trippedLines: tripped };
  }, [season, predictRes, mitigateRes, timelineStep, applyMitigationPreview, contingencyLines]);

  const isRunning = mitigateMut.isPending || predictMut.isPending;
  const errorMsg =
    (mitigateMut.error as Error | null)?.message ||
    (predictMut.error as Error | null)?.message;

  const verificationBadge = useMemo(() => {
    if (!mitigateRes) return null;
    if (mitigateRes.stage === 'verified') {
      return { label: 'PASSED (VERIFIED)', color: 'var(--accent-emerald)', ok: true };
    }
    if (mitigateRes.stage === 'no_action_needed') {
      return { label: 'NO ACTION NEEDED', color: 'var(--accent-cyan)', ok: true };
    }
    return { label: `FAILED (${mitigateRes.stage.toUpperCase()})`, color: 'var(--accent-rose)', ok: false };
  }, [mitigateRes]);

  return (
    <div>
      <RibbonHeader
        title="Simulation Control Center"
        subtitle="Sharavathi–Bengaluru 400 kV Dual-Circuit Corridor · 361 km · 39 Buses · 76 Lines"
        metadata={[
          SEASON_PROFILES[season].label,
          `Role: ${role}`,
          ...(theftAware ? [`Theft-Aware Lv ${intensity}`] : []),
        ]}
      />

      <AdvisoryBanner message={mitigateRes?.advisory} auditId={mitigateRes?.audit_id} />

      {/* Preset Scenario Selector Bar */}
      <div className="cg-surface mb-4 flex flex-wrap items-center gap-2 py-3">
        <span className="cg-metric-label m-0 mr-2">Verification Scenarios:</span>
        {TEST_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`cg-btn-secondary ${activePreset === p.id ? 'is-active' : ''}`}
            onClick={() => applyPreset(p)}
            disabled={isRunning}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Main Split: Map (left) + Controls (right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <CorridorMap
            height={470}
            lineLoading={lineLoading}
            trippedLines={trippedLines}
            selectedSection={section}
            selectedCircuit={circuit}
            onSelectLine={(sec, ckt) => {
              setActivePreset('');
              setSection(sec);
              setCircuit(ckt);
            }}
          />

          <div className="cg-surface mt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="cg-metric-label m-0">
                Cascade Propagation Timeline {applyMitigationPreview ? '(Mitigation Applied Preview)' : ''}
              </span>
              <span className="cg-mono text-xs" style={{ color: 'var(--accent-cyan)' }}>
                Step {timelineStep} / {maxStep} · {trippedLines.size} lines out
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={maxStep}
              value={timelineStep}
              disabled={!mitigateRes || applyMitigationPreview}
              onChange={(e) => setTimelineStep(Number(e.target.value))}
              className="w-full"
              style={{ accentColor: '#38bdf8' }}
              aria-label="Cascade Propagation Timeline"
            />
          </div>
        </div>

        {/* Solver Controls */}
        <div className="cg-surface flex flex-col gap-3.5 lg:col-span-4">
          <div className="flex items-center gap-2 text-base font-bold">
            <Activity size={18} color="#38bdf8" />
            <span>Contingency &amp; Solver Controls</span>
          </div>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="cg-metric-label m-0">Operating Season</span>
            <select
              value={season}
              onChange={(e) => {
                setActivePreset('');
                setSeason(e.target.value as Season);
              }}
              className="cg-select"
            >
              {Object.entries(SEASON_PROFILES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label} — {v.hydroMw} MW Hydro
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="cg-metric-label m-0">Corridor Section</span>
              <select
                value={section}
                onChange={(e) => {
                  setActivePreset('');
                  setSection(Number(e.target.value));
                }}
                className="cg-select"
              >
                {Array.from({ length: 38 }, (_, i) => (
                  <option key={i} value={i}>
                    S{i} (Lines {i * 2}, {i * 2 + 1})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-sm">
              <span className="cg-metric-label m-0">Circuit Outage</span>
              <select
                value={circuit}
                onChange={(e) => {
                  setActivePreset('');
                  setCircuit(e.target.value as CircuitChoice);
                }}
                className="cg-select"
              >
                <option value="A">Circuit A</option>
                <option value="B">Circuit B</option>
                <option value="A+B">Both (A+B)</option>
                <option value="none">None</option>
              </select>
            </label>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={tieLoss}
              onChange={(e) => {
                setActivePreset('');
                setTieLoss(e.target.checked);
              }}
            />
            <span>Include Nelamangala 200 MW Tie-Line Loss</span>
          </label>

          <hr className="cg-divider my-1" />

          <label className="flex flex-col gap-1 text-sm">
            <div className="flex justify-between">
              <span className="cg-metric-label m-0">Overload Threshold</span>
              <span className="cg-mono text-xs">{overloadThreshold}%</span>
            </div>
            <input
              type="range"
              min={80}
              max={150}
              step={5}
              value={overloadThreshold}
              onChange={(e) => setOverloadThreshold(Number(e.target.value))}
              style={{ accentColor: '#38bdf8' }}
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            <div className="flex justify-between">
              <span className="cg-metric-label m-0">Max Cascade Depth</span>
              <span className="cg-mono text-xs">{maxDepth} steps</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              value={maxDepth}
              onChange={(e) => setMaxDepth(Number(e.target.value))}
              style={{ accentColor: '#38bdf8' }}
            />
          </label>

          <div className="pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={theftAware}
                onChange={(e) => {
                  setActivePreset('');
                  setTheftAware(e.target.checked);
                }}
              />
              <span>Theft-Aware Hidden Load Mode</span>
            </label>
            {theftAware && (
              <label className="mt-2.5 flex flex-col gap-1 text-xs">
                <div className="flex justify-between">
                  <span style={{ color: 'var(--text-muted)' }}>Hidden Load Intensity</span>
                  <span className="cg-mono" style={{ color: 'var(--accent-amber)' }}>
                    {intensity} / 5
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={intensity}
                  onChange={(e) => setIntensity(Number(e.target.value))}
                  style={{ accentColor: '#f59e0b' }}
                />
              </label>
            )}
          </div>

          <button
            type="button"
            className="cg-btn-primary mt-1 flex items-center justify-center gap-2"
            onClick={() => void runSimulation()}
            disabled={isRunning}
          >
            <Play size={15} />
            <span>{isRunning ? 'Running AC Simulator + GNN...' : 'Simulate & Verify Mitigation'}</span>
          </button>

          {errorMsg && (
            <div className="text-xs" style={{ color: 'var(--accent-rose)' }}>
              Error: {errorMsg}
            </div>
          )}
        </div>
      </div>

      {/* Results & Verification Panels */}
      {mitigateRes && (
        <div className="mt-4 flex flex-col gap-4">
          {/* Metrics Row */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="cg-metric-card">
              <div className="cg-metric-label">Cascading Trips</div>
              <div className="cg-metric-value">{mitigateRes.before.trip_sequence.length}</div>
            </div>
            <div className="cg-metric-card">
              <div className="cg-metric-label">Before Load Lost</div>
              <div className="cg-metric-value" style={{ color: 'var(--accent-rose)' }}>
                {mitigateRes.before.total_lost_mw.toFixed(1)} MW ({mitigateRes.before.load_lost_pct.toFixed(1)}%)
              </div>
            </div>
            <div className="cg-metric-card">
              <div className="cg-metric-label">After Mitigation</div>
              <div className="cg-metric-value" style={{ color: 'var(--accent-emerald)' }}>
                {mitigateRes.recommendation.total_lost_mw.toFixed(1)} MW ({mitigateRes.recommendation.load_lost_pct.toFixed(1)}%)
              </div>
            </div>
            <div className="cg-metric-card">
              <div className="cg-metric-label">UFLS / Hidden Load</div>
              <div className="cg-metric-value">
                {mitigateRes.before.ufls_mw.toFixed(0)} / {mitigateRes.hidden_load_mw.toFixed(1)} MW
              </div>
            </div>
            {predictRes && (
              <div className="cg-metric-card">
                <div className="cg-metric-label">GNN Cascade Prob</div>
                <div className="cg-metric-value" style={{ color: 'var(--accent-cyan)' }}>
                  {(predictRes.has_cascade_prob * 100).toFixed(1)}%
                </div>
                <div className="cg-mono mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Est. {predictRes.predicted_load_lost_mw.toFixed(1)} MW [
                  {predictRes.load_loss_conformal_interval[0].toFixed(0)}–
                  {predictRes.load_loss_conformal_interval[1].toFixed(0)}]
                </div>
              </div>
            )}
          </div>

          {/* GNN vs Simulator Callout */}
          {predictRes && (
            <div
              className="cg-surface flex items-start gap-3 py-3 text-xs leading-relaxed"
              style={{ borderColor: 'rgba(167, 139, 250, 0.25)' }}
            >
              <Cpu size={17} color="#a78bfa" className="mt-0.5 shrink-0" />
              <div>
                <strong style={{ color: 'var(--text-primary)' }}>
                  GNN Screening vs. AC Simulator:
                </strong>{' '}
                <span style={{ color: 'var(--text-secondary)' }}>
                  The GNN ({predictRes.model_version}) generates a fast screening estimate trained at a fixed 100% thermal threshold ({(predictRes.confidence.conformal_coverage * 100).toFixed(0)}% conformal coverage). The physical AC simulator evaluates power flow at your configured{' '}
                  <span className="cg-mono">{overloadThreshold}%</span> threshold, so minor deltas are expected.
                </span>
              </div>
            </div>
          )}

          {/* Verified Mitigation Panel */}
          <details className="cg-surface" open>
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 font-bold">
              <span className="flex items-center gap-2">
                <ShieldCheck size={18} color="#38bdf8" />
                <span>Verified Remedial Action Plan ({mitigateRes.recommendation.n_actions} actions)</span>
              </span>
              {verificationBadge && (
                <span className="cg-status-tag" style={{ color: verificationBadge.color }}>
                  {verificationBadge.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                  <span>{verificationBadge.label}</span>
                </span>
              )}
            </summary>

            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <div className="cg-metric-label">Recommended Operator Actions</div>
                {mitigateRes.action_text.length === 0 ? (
                  <p className="my-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    No remedial dispatch required for this contingency.
                  </p>
                ) : (
                  <ul className="my-2 list-disc pl-5 text-sm leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                    {mitigateRes.action_text.map((act, idx) => (
                      <li key={idx} className="mb-1.5">
                        {act}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-4 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    className={`cg-btn-secondary ${applyMitigationPreview ? 'is-active' : ''}`}
                    onClick={() => setApplyMitigationPreview((v) => !v)}
                  >
                    {applyMitigationPreview ? 'Revert Map to Pre-Mitigation' : 'Preview Mitigation on Map'}
                  </button>

                  <button
                    type="button"
                    className="cg-btn-primary"
                    disabled={auditApproved || verifyAuditMut.isPending}
                    onClick={() =>
                      verifyAuditMut.mutate(
                        {
                          id: mitigateRes.audit_id,
                          payload: { status: 'verified', operator_role: role },
                        },
                        { onSuccess: () => setAuditApproved(true) }
                      )
                    }
                  >
                    {auditApproved ? 'Approved & Logged to Audit' : 'Approve & Log Recommendation'}
                  </button>
                </div>
              </div>

              <div
                className="lg:col-span-5 lg:border-l lg:pl-6"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="cg-metric-label">Hydro &amp; Tie Dispatch Envelope</div>
                <dl className="cg-mono mt-2 grid grid-cols-2 gap-y-2 text-xs">
                  <dt style={{ color: 'var(--text-muted)' }}>Hydro Target</dt>
                  <dd className="m-0 text-right">{mitigateRes.recommendation.hydro_mw.toFixed(1)} MW</dd>
                  <dt style={{ color: 'var(--text-muted)' }}>Hydro Bounds</dt>
                  <dd className="m-0 text-right">
                    {mitigateRes.hydro_bounds.min_mw}–{mitigateRes.hydro_bounds.max_mw} MW
                  </dd>
                  <dt style={{ color: 'var(--text-muted)' }}>Tie Import</dt>
                  <dd className="m-0 text-right">{mitigateRes.recommendation.tie_mw.toFixed(1)} MW</dd>
                  <dt style={{ color: 'var(--text-muted)' }}>Post-Mitigation Max Load</dt>
                  <dd className="m-0 text-right">{mitigateRes.recommendation.max_loading_pct.toFixed(1)}%</dd>
                  <dt style={{ color: 'var(--text-muted)' }}>Ramp Rate</dt>
                  <dd className="m-0 text-right">{mitigateRes.hydro_bounds.ramp_mw_per_min} MW/min</dd>
                </dl>
              </div>
            </div>

            {(mitigateRes.brief || (mitigateRes.similar && mitigateRes.similar.length > 0)) && (
              <>
                <hr className="cg-divider" />
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  {mitigateRes.brief && (
                    <div className="lg:col-span-7">
                      <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                        <Sparkles size={15} color="#38bdf8" />
                        <span>Scenario Incident Brief ({mitigateRes.brief.mode})</span>
                      </div>
                      <p className="m-0 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {mitigateRes.brief.brief}
                      </p>
                      {mitigateRes.brief.citations.length > 0 && (
                        <div className="cg-mono mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: 'var(--accent-cyan)' }}>
                          {mitigateRes.brief.citations.map((c, idx) => (
                            <span key={idx}>
                              [{idx + 1}] {String(c.title ?? c.source ?? 'SOP')}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {mitigateRes.similar && mitigateRes.similar.length > 0 && (
                    <div
                      className="lg:col-span-5 lg:border-l lg:pl-6"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="cg-metric-label">Similar Historical Cases</div>
                      <div className="mt-2 flex flex-col gap-2">
                        {mitigateRes.similar.map((s, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between pb-1.5 text-xs"
                            style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}
                          >
                            <span className="cg-mono font-semibold">{s.case_id}</span>
                            <span className="cg-mono" style={{ color: 'var(--text-muted)' }}>
                              {s.outcome ?? 'Resolved'}
                              {s.similarity !== undefined ? ` · ${(s.similarity * 100).toFixed(0)}%` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </details>

          {/* Critical Lines & Cascade Sequence Tables */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="cg-surface">
              <div className="cg-metric-label flex items-center gap-1.5">
                <AlertTriangle size={14} color="#f59e0b" />
                <span>Critical Lines</span>
              </div>
              <table className="mt-2 w-full border-collapse text-xs">
                <thead>
                  <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                    <th className="px-2 py-2 text-left font-semibold">Line</th>
                    <th className="px-2 py-2 text-right font-semibold">Loading</th>
                    <th className="px-2 py-2 text-left font-semibold">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {mitigateRes.before.critical_lines.map((cl, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td className="cg-mono px-2 py-2">{cl.name}</td>
                      <td className="cg-mono px-2 py-2 text-right">{cl.loading_pct.toFixed(1)}%</td>
                      <td className="px-2 py-2" style={{ color: 'var(--text-secondary)' }}>
                        {cl.reason ?? 'Thermal limit'}
                      </td>
                    </tr>
                  ))}
                  {mitigateRes.before.critical_lines.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-2 py-3" style={{ color: 'var(--text-muted)' }}>
                        No overloaded lines reported under current operating parameters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="cg-surface">
              <div className="cg-metric-label">Cascade Trip Sequence</div>
              <table className="mt-2 w-full border-collapse text-xs">
                <thead>
                  <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                    <th className="px-2 py-2 text-left font-semibold">Iter</th>
                    <th className="px-2 py-2 text-left font-semibold">Line</th>
                    <th className="px-2 py-2 text-right font-semibold">Loading</th>
                    <th className="px-2 py-2 text-left font-semibold">Cause</th>
                  </tr>
                </thead>
                <tbody>
                  {mitigateRes.before.trip_sequence.map((step, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.08)' }}>
                      <td className="cg-mono px-2 py-2">{step.iteration}</td>
                      <td className="cg-mono px-2 py-2">{step.name}</td>
                      <td className="cg-mono px-2 py-2 text-right">
                        {step.loading_pct !== undefined ? `${step.loading_pct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-2 py-2" style={{ color: 'var(--text-secondary)' }}>
                        {step.reason}
                      </td>
                    </tr>
                  ))}
                  {mitigateRes.before.trip_sequence.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-2 py-3" style={{ color: 'var(--text-muted)' }}>
                        No secondary cascading trips occurred.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
