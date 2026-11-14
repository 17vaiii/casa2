// src/components/panels/RecommendationPanel.tsx
import { Card, Badge, Alert, Button, Expander, MetricCard } from "@components/ui";
import type { MitigateResponse } from "@api/types";

interface RecommendationPanelProps {
  mitigation: MitigateResponse;
  onApplyToggle: (apply: boolean) => void;
  applyPlan: boolean;
  afterNet?: any; // pandapower network after applying plan
}

export function RecommendationPanel({ mitigation, onApplyToggle, applyPlan, afterNet }: RecommendationPanelProps) {
  const { recommendation, before, action_text, stage, audit_id } = mitigation;
  const verified = recommendation.verified;

  return (
    <Card className="mt-3">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-lg font-semibold">🛡️ Verified Mitigation</h3>
        <Badge variant={verified ? "success" : "warning"}>
          {verified ? "✅ Verified" : "⚠️ Unverified"}
        </Badge>
      </div>

      <div className="grid-4 gap-3 mb-4">
        <MetricCard label="Load Lost (No Action)" value={`${before.load_lost_pct.toFixed(1)}%`} />
        <MetricCard
          label="Load Lost (With Plan)"
          value={`${recommendation.load_lost_pct.toFixed(1)}%`}
          delta={`${(recommendation.load_lost_pct - before.load_lost_pct).toFixed(1)} pts`}
          deltaColor="negative"
        />
        <MetricCard label="Actions" value={recommendation.n_actions} />
        <MetricCard label="Simulator Verification" value={verified ? "PASSED" : "FAILED"} />
      </div>

      <div className="mb-3">
        <strong>Recommended Actions:</strong>
        <ul className="mt-2 space-y-1">
          {action_text.map((action, i) => (
            <li key={i} className="text-sm flex items-center gap-2">
              <span className="badge badge-info text-xs">{i + 1}</span>
              {action}
            </li>
          ))}
        </ul>
      </div>

      <label className="toggle mb-3" style={{ display: "block" }}>
        <input
          type="checkbox"
          checked={applyPlan}
          onChange={e => onApplyToggle(e.target.checked)}
        />
        <span className="toggle-slider"></span>
        <span className="toggle-label">Apply plan (simulated)</span>
      </label>

      {applyPlan && afterNet && (
        <Alert variant="success">
          Plan applied in simulation. Load loss reduced from {before.load_lost_pct.toFixed(1)}% to {recommendation.load_lost_pct.toFixed(1)}%.
        </Alert>
      )}

      <Expander title="📚 Similar Historical Cases" defaultOpen={false}>
        <p className="text-sm text-muted">Case library integration requires Qdrant backend.</p>
      </Expander>

      <Expander title="📝 AI Incident Brief" defaultOpen={false}>
        {mitigation.brief ? (
          <div className="prose prose-invert max-w-none">
            <p className="text-sm text-muted mb-2">Mode: {mitigation.brief.mode}</p>
            <div dangerouslySetInnerHTML={{ __html: mitigation.brief.brief.replace(/\n/g, "<br/>") }} />
            {mitigation.brief.warnings?.length && (
              <Alert variant="warning" className="mt-3">
                Warnings: {mitigation.brief.warnings.join("; ")}
              </Alert>
            )}
            <details className="mt-3">
              <summary className="text-sm">Citations</summary>
              <ul className="text-sm mt-2 space-y-1">
                {mitigation.brief.citations.filter(c => c.cited).map((cit, i) => (
                  <li key={i}>[{cit.n}] {cit.title} - {cit.section} ({cit.status})</li>
                ))}
              </ul>
            </details>
          </div>
        ) : (
          <p className="text-muted">Brief not available. Enable <code>brief: true</code> in mitigation options.</p>
        )}
      </Expander>

      <div className="mt-3 text-xs text-muted">
        Audit ID: <code>{audit_id}</code> · Stage: {stage} · Advisory: {mitigation.advisory.slice(0, 80)}...
      </div>
    </Card>
  );
}