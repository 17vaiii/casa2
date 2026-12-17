// src/components/twin/Inspector.tsx
// The selected line: true vs estimated loading, its recent history and its look-ahead risk.
import type { ReactNode } from "react";
import type { CorridorSection } from "@api/types";
import type { Frame } from "@api/twinTypes";
import type { TickSample } from "@hooks/useTwinStream";
import { Badge, Card, EvalOnly, fmt, lineLabel, loadingTone, sectionOf } from "./format";
import { Sparkline } from "./Sparkline";

const OUTCOME_LABEL: Record<string, string> = {
  secure: "secure",
  islanding: "islanding",
  overload_cascade: "overload cascade",
  voltage_collapse: "voltage collapse",
};

function Row({ label, value, extra }: { label: string; value: string; extra?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1 border-t border-dark-outline-variant first:border-t-0">
      <span className="font-label text-label-md text-dark-on-surface-variant inline-flex items-center gap-1.5">
        {label}
        {extra}
      </span>
      <span className="font-mono text-mono-md text-dark-on-surface">{value}</span>
    </div>
  );
}

export function Inspector({
  frame,
  sections,
  line,
  history,
}: {
  frame: Frame;
  sections: CorridorSection[];
  line: number;
  history: TickSample[];
}) {
  const section = sectionOf(sections, line);
  const inService = frame.line_in_service[line];
  const value = frame.line_loading_pct[line];
  const estimate = frame.line_loading_pct_est[line];
  const tone = inService ? loadingTone(estimate ?? value) : "critical";
  const ahead = frame.lookahead;
  const ranked = ahead.top_contingencies.find((c) => c.line === line);
  const points = history.map((s) => ({ tick: s.tick, simTime: s.simTime, value: s.loading[line], estimate: s.loadingEst[line] }));

  return (
    <Card
      title="Inspector"
      aside={
        inService ? (
          <Badge tone={tone} icon={tone === "normal" ? "check_circle" : "warning"}>
            in service
          </Badge>
        ) : (
          <Badge tone="critical" icon="power_off">
            tripped
          </Badge>
        )
      }
    >
      <div className="flex flex-col gap-0.5">
        <span className="font-title text-title-md text-dark-on-surface">{lineLabel(sections, line)}</span>
        <span className="font-mono text-mono-sm text-dark-outline">
          {section ? `line ${line} · km ${section.km_from}–${section.km_to}` : `line ${line}`}
        </span>
      </div>

      <div className="flex flex-col">
        <Row label="Estimated loading (twin)" value={`${fmt(estimate)} %`} />
        <Row label="True loading" extra={<EvalOnly />} value={`${fmt(value)} %`} />
        <Row
          label="Estimate − true"
          extra={<EvalOnly />}
          value={estimate !== null && value !== null ? `${fmt(estimate - value, 2)} pp` : "—"}
        />
      </div>

      <div className="flex flex-col gap-1">
        <span className="font-label text-label-sm text-dark-outline">Last {points.length} ticks</span>
        <Sparkline points={points} />
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="font-label text-label-sm text-dark-outline">
          Look-ahead: outage of this line in {ahead.horizon_min} min
          {ahead.computed_tick !== null && ` (computed at tick ${ahead.computed_tick})`}
        </span>
        {ahead.status !== "ok" ? (
          <span className="font-body text-body-sm text-dark-on-surface-variant">
            {ahead.status === "model_unavailable"
              ? "GNN checkpoint not found; look-ahead is off."
              : ahead.status === "no_estimate"
              ? "No state estimate to look ahead from."
              : "Waiting for the first look-ahead."}
          </span>
        ) : !inService ? (
          <span className="font-body text-body-sm text-dark-on-surface-variant">
            The line is already out of service, so its outage is not a contingency.
          </span>
        ) : (
          <>
            <Row label="GNN cascade probability" value={fmt(ahead.p_cascade_by_line[line], 3)} />
            {ranked ? (
              <Row
                label="AC-verified (top 3)"
                value={`${OUTCOME_LABEL[ranked.outcome]} · ${fmt(ranked.verified_load_loss_mw)} MW lost`}
              />
            ) : (
              <span className="font-body text-body-sm text-dark-outline">Not in the top 3, so not verified by the AC simulator.</span>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
