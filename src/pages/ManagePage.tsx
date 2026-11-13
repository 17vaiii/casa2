import React, { useMemo, useState } from 'react';
import { CheckCheck, Eye, FlaskConical, Search, ShieldAlert } from 'lucide-react';
import { useLogRecommendation, useTheftScore, useVerifyAudit } from '../api/client';
import {
  useFeederBalance,
  useStaticInspectionLeads,
  type StaticInspectionLead,
} from '../api/staticData';
import { PlotlyDark } from '../components/Charts/PlotlyDark';
import { AdvisoryBanner } from '../components/Layout/AdvisoryBanner';
import { RibbonHeader } from '../components/Layout/RibbonHeader';
import { CorridorMap, type FeederMapMarker } from '../components/Map/CorridorMap';
import {
  CORRIDOR_COORDS_LATLON,
  SUBSTATION_ORDER,
  type SubstationId,
} from '../constants/topology';
import { useRole } from '../context/RoleContext';

type MapLayerMode = 'resilience' | 'theft' | 'combined';
type TheftType = 'meter_bypass' | 'ct_tamper' | 'night_hook' | 'billing_drift';

function getLeadKey(lead: StaticInspectionLead): string {
  return lead.consumer_ref ?? lead.lead_id ?? `LEAD-${lead.rank}`;
}

export const ManagePage: React.FC = () => {
  const { role } = useRole();
  const { data: feeders = [] } = useFeederBalance();
  const { data: staticLeads = [] } = useStaticInspectionLeads();

  const theftScoreMut = useTheftScore();
  const logRecMut = useLogRecommendation();
  const verifyAuditMut = useVerifyAudit();

  const [layerMode, setLayerMode] = useState<MapLayerMode>('combined');
  const [selectedFeeder, setSelectedFeeder] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');
  const [minScore, setMinScore] = useState<number>(0);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  const [selectedLead, setSelectedLead] = useState<StaticInspectionLead | null>(null);
  const [leadAuditStatus, setLeadAuditStatus] = useState<Record<string, string>>({});

  const [injSubstation, setInjSubstation] = useState<SubstationId>('NELAMANGALA');
  const [injFeeder, setInjFeeder] = useState<string>('FDR-NEL-03');
  const [injTheftType, setInjTheftType] = useState<TheftType>('meter_bypass');
  const [injectedLeads, setInjectedLeads] = useState<StaticInspectionLead[]>([]);

  const allLeads = useMemo(
    () => [...injectedLeads, ...staticLeads],
    [injectedLeads, staticLeads]
  );

  const suspiciousFeeders = useMemo(
    () => feeders.filter((f) => f.flagged || f.z >= 2.0),
    [feeders]
  );

  const topZFeeders = useMemo(
    () => [...feeders].sort((a, b) => b.z - a.z).slice(0, 10).reverse(),
    [feeders]
  );

  const feederMarkers = useMemo<FeederMapMarker[]>(() => {
    if (layerMode === 'resilience') return [];
    return feeders.slice(0, 20).map((f, idx) => {
      const sub = (f.substation as SubstationId | undefined) ?? SUBSTATION_ORDER[idx % SUBSTATION_ORDER.length];
      const [baseLat, baseLon] = CORRIDOR_COORDS_LATLON[sub] ?? CORRIDOR_COORDS_LATLON.NELAMANGALA;
      const jitterLat = ((idx % 5) - 2) * 0.04;
      const jitterLon = (Math.floor(idx / 5) - 1.5) * 0.04;
      return {
        id: f.node_id,
        label: f.node_id,
        lat: baseLat + jitterLat,
        lon: baseLon + jitterLon,
        zScore: f.z,
        flagged: f.flagged,
      };
    });
  }, [feeders, layerMode]);

  const filteredLeads = useMemo(() => {
    return allLeads.filter((lead) => {
      const key = getLeadKey(lead).toLowerCase();
      const feeder = (lead.feeder_id ?? '').toLowerCase();
      if (selectedFeeder && feeder !== selectedFeeder.toLowerCase()) return false;
      if (
        searchText &&
        !key.includes(searchText.toLowerCase()) &&
        !feeder.includes(searchText.toLowerCase())
      ) {
        return false;
      }
      if (lead.score < minScore) return false;
      if (severityFilter !== 'all' && lead.confidence !== severityFilter) return false;
      return true;
    });
  }, [allLeads, selectedFeeder, searchText, minScore, severityFilter]);

  async function handleAuditAction(
    lead: StaticInspectionLead,
    status: 'acknowledged' | 'reviewed'
  ) {
    const key = getLeadKey(lead);
    const created = await logRecMut.mutateAsync({
      kind: 'theft_inspection_lead',
      payload: {
        consumer_ref: key,
        feeder_id: lead.feeder_id ?? 'unknown',
        score: lead.score,
        confidence: lead.confidence,
      },
    });
    await verifyAuditMut.mutateAsync({
      id: created.audit_id,
      payload: {
        status,
        operator_role: role,
        notes: `Manager ${status} via dashboard`,
      },
    });
    setLeadAuditStatus((prev) => ({
      ...prev,
      [key]: `${status.toUpperCase()} (${created.audit_id})`,
    }));
  }

  async function handleInjectTheft() {
    const res = await theftScoreMut.mutateAsync({
      snapshot: {
        synthetic_injection: true,
        substation: injSubstation,
        feeder_id: injFeeder,
        theft_type: injTheftType,
        meter_readings: {
          feeder_id: injFeeder,
          substation: injSubstation,
          anomaly_pattern: injTheftType,
          residual_z: 3.8,
        },
      },
      options: { top_k: 5 },
    });

    setInjectedLeads(
      res.leads.map((l) => ({
        ...l,
        feeder_id: l.feeder_id || injFeeder,
      }))
    );
    setSelectedFeeder('');
  }

  return (
    <div>
      <RibbonHeader
        title="Manager Executive Dashboard"
        subtitle="Unified Corridor Resilience & Non-Technical Loss Triage"
        metadata={[`Layer: ${layerMode}`, `Role: ${role}`]}
      />

      <AdvisoryBanner message="Human-in-the-Loop Policy: Inspection leads are probabilistic triage indicators and never conclusive proof of theft. Field verification is mandatory." />

      {/* KPI Row */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <div className="cg-metric-card">
          <div className="cg-metric-label">Grid State</div>
          <div className="cg-metric-value text-lg" style={{ color: 'var(--accent-emerald)' }}>
            N-0 NOMINAL
          </div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Active Failures</div>
          <div className="cg-metric-value">0 / 76</div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Suspicious Feeders</div>
          <div className="cg-metric-value" style={{ color: 'var(--accent-rose)' }}>
            {suspiciousFeeders.length}
          </div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Ranked Leads</div>
          <div className="cg-metric-value" style={{ color: 'var(--accent-cyan)' }}>
            {allLeads.length}
          </div>
        </div>
        <div className="cg-metric-card">
          <div className="cg-metric-label">Demo Scenarios</div>
          <div className="cg-metric-value">7 Ready</div>
        </div>
      </div>

      {/* Map + Top-Z Feeder Chart */}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="cg-surface lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="cg-metric-label m-0">Corridor Intelligence Map</span>
            <div className="flex items-center gap-1.5">
              {(['resilience', 'theft', 'combined'] as MapLayerMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setLayerMode(mode)}
                  className={`cg-btn-secondary ${layerMode === mode ? 'is-active' : ''}`}
                >
                  {mode === 'resilience' ? 'Grid Resilience' : mode === 'theft' ? 'Loss & Theft' : 'Combined'}
                </button>
              ))}
            </div>
          </div>
          <CorridorMap
            height={360}
            feederMarkers={feederMarkers}
            lineLoading={layerMode === 'theft' ? {} : undefined}
          />
        </div>

        <div className="cg-surface lg:col-span-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="cg-metric-label m-0">
              Top-Z Feeder Anomalies (Click bar to filter)
            </span>
            {selectedFeeder && (
              <button
                type="button"
                className="cg-btn-secondary"
                onClick={() => setSelectedFeeder('')}
              >
                Clear: {selectedFeeder}
              </button>
            )}
          </div>
          <PlotlyDark
            height={355}
            data={[
              {
                type: 'bar',
                orientation: 'h',
                x: topZFeeders.map((f) => f.z),
                y: topZFeeders.map((f) => f.node_id),
                marker: {
                  color: topZFeeders.map((f) => (f.flagged ? '#fb7185' : '#38bdf8')),
                },
              },
            ]}
            layout={{
              margin: { l: 105, r: 16, t: 12, b: 36 },
              xaxis: { title: { text: 'Residual Z-Score' } },
            }}
            onClick={(ev) => {
              const clickedNode = ev.points?.[0]?.y;
              if (typeof clickedNode === 'string') {
                setSelectedFeeder((prev) => (prev === clickedNode ? '' : clickedNode));
              }
            }}
          />
        </div>
      </div>

      {/* Field Inspection Lead Review + Synthetic Theft Injection Lab */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="cg-surface lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="cg-metric-label m-0">
              Field Inspection Lead Review (Hashed Consumer Refs)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  size={14}
                  className="pointer-events-none absolute top-2.5 left-2.5"
                  style={{ color: 'var(--text-muted)' }}
                />
                <input
                  type="text"
                  placeholder="Search ref or feeder..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  className="cg-input w-44 pl-8"
                />
              </div>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)}
                className="cg-select"
              >
                <option value="all">All Confidence</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <input
                type="number"
                min={0}
                max={1}
                step={0.1}
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                className="cg-input cg-mono w-20"
                title="Minimum score"
                aria-label="Minimum score"
              />
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-subtle)' }}>
                  <th className="px-2 py-2 text-left font-semibold">Rank</th>
                  <th className="px-2 py-2 text-left font-semibold">Consumer Ref</th>
                  <th className="px-2 py-2 text-left font-semibold">Feeder</th>
                  <th className="px-2 py-2 text-right font-semibold">Score</th>
                  <th className="px-2 py-2 text-left font-semibold">Confidence</th>
                  <th className="px-2 py-2 text-left font-semibold">Audit</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeads.slice(0, 40).map((lead) => {
                  const key = getLeadKey(lead);
                  const auditState = leadAuditStatus[key];
                  const isSelected = selectedLead && getLeadKey(selectedLead) === key;
                  return (
                    <tr
                      key={key}
                      onClick={() => setSelectedLead(lead)}
                      className="cursor-pointer transition-colors"
                      style={{
                        background: isSelected ? 'rgba(56, 189, 248, 0.08)' : 'transparent',
                        borderBottom: '1px solid rgba(148, 163, 184, 0.08)',
                      }}
                    >
                      <td className="cg-mono px-2 py-2">#{lead.rank}</td>
                      <td className="cg-mono px-2 py-2 font-semibold">{key}</td>
                      <td className="cg-mono px-2 py-2">{lead.feeder_id ?? '—'}</td>
                      <td className="cg-mono px-2 py-2 text-right">{lead.score.toFixed(3)}</td>
                      <td
                        className="cg-mono px-2 py-2 font-semibold"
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
                      </td>
                      <td className="cg-mono px-2 py-2" style={{ color: 'var(--text-muted)' }}>
                        {auditState ?? 'PENDING'}
                      </td>
                    </tr>
                  );
                })}
                {filteredLeads.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-2 py-4" style={{ color: 'var(--text-muted)' }}>
                      No inspection leads match the active filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {selectedLead && (
            <>
              <hr className="cg-divider" />
              <div>
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="cg-mono text-sm font-bold">{getLeadKey(selectedLead)}</span>
                    <span className="cg-mono ml-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                      {selectedLead.feeder_id} · Score {selectedLead.score.toFixed(3)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="cg-btn-secondary flex items-center gap-1.5"
                      onClick={() => void handleAuditAction(selectedLead, 'acknowledged')}
                    >
                      <CheckCheck size={14} />
                      <span>Acknowledge</span>
                    </button>
                    <button
                      type="button"
                      className="cg-btn-primary flex items-center gap-1.5"
                      onClick={() => void handleAuditAction(selectedLead, 'reviewed')}
                    >
                      <Eye size={14} />
                      <span>Mark Reviewed</span>
                    </button>
                  </div>
                </div>
                {selectedLead.reason_codes?.map((rc, i) => (
                  <div key={i} className="mb-1 text-xs leading-relaxed">
                    <span
                      className="cg-mono mr-2 font-semibold"
                      style={{
                        color: rc.kind === 'supporting' ? 'var(--accent-rose)' : 'var(--accent-emerald)',
                      }}
                    >
                      [{rc.kind === 'supporting' ? '+' : '−'} {rc.code}]
                    </span>
                    <span style={{ color: 'var(--text-secondary)' }}>{rc.text}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Synthetic Theft Injection Lab */}
        <div className="cg-surface flex flex-col gap-3 lg:col-span-4">
          <div className="flex items-center gap-2 text-base font-bold">
            <FlaskConical size={18} color="#a78bfa" />
            <span>Synthetic Theft Injection Lab</span>
          </div>
          <p className="m-0 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            Inject a synthetic NTL signature and score immediately via <span className="cg-mono">/api/theft-score</span>.
          </p>

          <label className="flex flex-col gap-1">
            <span className="cg-metric-label m-0">Substation</span>
            <select
              value={injSubstation}
              onChange={(e) => setInjSubstation(e.target.value as SubstationId)}
              className="cg-select"
            >
              {SUBSTATION_ORDER.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="cg-metric-label m-0">Feeder ID</span>
            <input
              type="text"
              value={injFeeder}
              onChange={(e) => setInjFeeder(e.target.value)}
              className="cg-input cg-mono"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="cg-metric-label m-0">Theft Pattern</span>
            <select
              value={injTheftType}
              onChange={(e) => setInjTheftType(e.target.value as TheftType)}
              className="cg-select"
            >
              <option value="meter_bypass">Direct Meter Bypass</option>
              <option value="ct_tamper">CT Ratio Tampering</option>
              <option value="night_hook">Nighttime Hook Load</option>
              <option value="billing_drift">Gradual Billing Drift</option>
            </select>
          </label>

          <button
            type="button"
            className="cg-btn-primary mt-1 flex items-center justify-center gap-2"
            disabled={theftScoreMut.isPending}
            onClick={() => void handleInjectTheft()}
          >
            <ShieldAlert size={15} />
            <span>{theftScoreMut.isPending ? 'Scoring via P4 Fusion...' : 'Inject & Score Synthetic Theft'}</span>
          </button>

          {theftScoreMut.data && (
            <div
              className="rounded-lg p-3 text-xs"
              style={{
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                color: 'var(--text-secondary)',
              }}
            >
              Scored {theftScoreMut.data.n_scored} readings · Audit ID:{' '}
              <span className="cg-mono font-semibold" style={{ color: 'var(--accent-emerald)' }}>
                {theftScoreMut.data.audit_id}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
