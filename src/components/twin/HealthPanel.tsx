// src/components/twin/HealthPanel.tsx
// Alerts, the sync check's worst residuals, the look-ahead ranking and per-stage timings.
import type { CorridorSection } from "@api/types";
import type { Frame } from "@api/twinTypes";
import { Badge, Card, fmt, lineLabel } from "./format";

const LEVEL = {
  info: { tone: "unavailable", icon: "info" },
  warning: { tone: "high", icon: "warning" },
  critical: { tone: "critical", icon: "error" },
} as const;

export function HealthPanel({
  frame,
  sections,
  onSelect,
}: {
  frame: Frame;
  sections: CorridorSection[];
  onSelect: (line: number) => void;
}) {
  const sync = frame.sync;
  const ahead = frame.lookahead;
  const t = frame.timings_ms;

  return (
    <Card title="Twin health">
      <div className="flex flex-col gap-1.5">
        <span className="font-label text-label-sm text-dark-outline">Alerts</span>
        {frame.alerts.length === 0 ? (
          <span className="font-body text-body-sm text-dark-on-surface-variant">None.</span>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {frame.alerts.map((alert, i) => (
              <li key={`${alert.code}-${i}`} className="flex items-start gap-2">
                <Badge tone={LEVEL[alert.level].tone} icon={LEVEL[alert.level].icon}>
                  {alert.source}
                </Badge>
                <span className="font-body text-body-sm text-dark-on-surface">{alert.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {sync && (
        <div className="flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-dark-outline">Largest normalised residuals</span>
          <ul className="font-mono text-mono-sm text-dark-on-surface">
            {sync.worst_measurements.map((m) => (
              <li key={m.index} className="flex justify-between gap-2">
                <span className="truncate">{m.label}</span>
                <span>{fmt(m.normalized_residual, 2)}</span>
              </li>
            ))}
          </ul>
          {sync.bad_data_confirmed && (
            <p className="font-body text-body-sm text-status-high">
              {sync.removed_measurements.length > 0
                ? `Bad data confirmed and removed: ${sync.removed_measurements.join(", ")} (χ² after removal ${fmt(sync.chi2_after_removal)}).`
                : "Bad data confirmed, but no measurement could be removed."}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="font-label text-label-sm text-dark-outline">
          {`Look-ahead ranking (GNN, then AC-verified)${ahead.computed_tick !== null ? ` · tick ${ahead.computed_tick}` : ""}`}
        </span>
        {ahead.top_contingencies.length === 0 ? (
          <span className="font-body text-body-sm text-dark-on-surface-variant">{ahead.status.replace("_", " ")}</span>
        ) : (
          <ol className="flex flex-col gap-1">
            {ahead.top_contingencies.map((c) => (
              <li key={c.line}>
                <button
                  type="button"
                  onClick={() => onSelect(c.line)}
                  className="w-full flex flex-col gap-0.5 px-2 py-1 rounded hover:bg-dark-surface-container-high text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dark-primary"
                >
                  <span className="font-body text-body-sm text-dark-on-surface">{`${lineLabel(sections, c.line)} (line ${c.line})`}</span>
                  <span className="font-mono text-mono-sm text-dark-on-surface-variant">
                    {`p ${fmt(c.p_cascade, 3)} · ${c.outcome.replace("_", " ")} · ${fmt(c.verified_load_loss_mw, 0)} MW`}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>

      <p className="font-mono text-mono-sm text-dark-outline">
        {`tick ${fmt(t.total, 0)} ms = pf ${fmt(t.pf, 0)} · se ${fmt(t.se, 0)} · χ² ${fmt(t.chi2, 0)} · predict ${fmt(t.predict, 0)}`}
      </p>
    </Card>
  );
}
