// src/components/panels/ImpactComparison.tsx
import { Card, MetricCard, Expander } from "@components/ui";
import type { MitigateResponse } from "@api/types";

interface ImpactComparisonProps {
  baseline: MitigateResponse;
  theftAware: MitigateResponse;
  hiddenMw: number;
  source: "synthetic" | "precomputed";
}

export function ImpactComparison({ baseline, theftAware, hiddenMw, source }: ImpactComparisonProps) {
  const base = baseline.before;
  const aware = theftAware.before;

  return (
    <Expander title="⚖️ Clean vs Theft-Aware Impact Comparison" defaultOpen>
      <div className="grid-4 gap-3 mb-3">
        <MetricCard label="Baseline Trips" value={base.trip_sequence.length} />
        <MetricCard
          label="Theft-Aware Trips"
          value={aware.trip_sequence.length}
          delta={aware.trip_sequence.length - base.trip_sequence.length}
        />
        <MetricCard label="Baseline Load Lost" value={`${base.total_lost_mw.toFixed(1)} MW`} />
        <MetricCard
          label="Theft-Aware Load Lost"
          value={`${aware.total_lost_mw.toFixed(1)} MW`}
          delta={`${(aware.total_lost_mw - base.total_lost_mw).toFixed(1)} MW`}
        />
      </div>

      {(baseline.recommendation.verified !== theftAware.recommendation.verified) && (
        <div className="grid-2 gap-3 mb-3">
          <MetricCard label="Baseline Verified" value={baseline.recommendation.verified ? "Yes" : "No"} />
          <MetricCard
            label="Theft-Aware Verified"
            value={theftAware.recommendation.verified ? "Yes" : "No"}
          />
        </div>
      )}

      <div className="radio-group mb-3" style={{ maxWidth: "400px" }}>
        {["baseline", "theft-aware"].map(view => (
          <label key={view} className="radio-item" style={{ flex: 1 }}>
            <input
              type="radio"
              name="impact-view"
              value={view}
              defaultChecked={view === "baseline"}
            />
            <span className="radio-label text-center">{view === "baseline" ? "Baseline" : "Theft-Aware"}</span>
          </label>
        ))}
      </div>

      <p className="text-sm text-muted">
        Both evaluations execute identical contingencies under matched seasonal parameters.
      </p>
      <p className="text-sm text-muted">
        Estimated hidden load applied in theft-aware state: {hiddenMw.toFixed(3)} MW.
        {source === "synthetic"
          ? "Derived from active synthetic feeder energy-balance calculation."
          : "Derived from pre-computed distribution substation residual model."}
      </p>
    </Expander>
  );
}