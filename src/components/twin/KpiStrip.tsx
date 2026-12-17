// src/components/twin/KpiStrip.tsx
// Headline numbers of the latest frame. Values that use ground truth carry an "eval only" tag.
import type { ReactNode } from "react";
import type { Frame } from "@api/twinTypes";
import { Badge, EvalOnly, fmt, loadingTone, seriesMax } from "./format";

function Tile({ label, children, foot }: { label: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="p-3 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-1.5 min-w-0">
      <span className="font-label text-label-sm text-dark-outline inline-flex items-center gap-1.5">{label}</span>
      <div className="flex flex-wrap items-baseline gap-2">{children}</div>
      {foot && <span className="font-mono text-mono-sm text-dark-on-surface-variant">{foot}</span>}
    </div>
  );
}

function Big({ children }: { children: ReactNode }) {
  return <span className="font-mono text-mono-lg text-dark-on-surface">{children}</span>;
}

export function KpiStrip({ frame }: { frame: Frame }) {
  const maxTrue = seriesMax(frame.line_loading_pct);
  const maxEst = seriesMax(frame.line_loading_pct_est);
  const loadTone = loadingTone(maxEst ?? maxTrue);
  const err = frame.se_error;
  const sync = frame.sync;
  const ahead = frame.lookahead;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      <Tile label="Simulated time" foot={`${frame.season.replace("_", "-")} · tick ${frame.tick} · ${frame.speed}×`}>
        <Big>{frame.sim_time}</Big>
        {frame.mode === "live" ? (
          <Badge tone="normal" icon="play_circle">LIVE</Badge>
        ) : (
          <Badge tone="unavailable" icon="pause_circle">PAUSED</Badge>
        )}
      </Tile>

      <Tile
        label="Total load"
        foot={`hydro ${fmt(frame.hydro_mw, 0)} · tie ${frame.tie_in_service ? fmt(frame.tie_mw, 0) : "lost"} · shed ${fmt(frame.shed_load_mw, 0)} MW`}
      >
        <Big>{fmt(frame.total_load_mw, 0)}</Big>
        <span className="font-label text-label-md text-dark-on-surface-variant">MW</span>
      </Tile>

      <Tile label="Max line loading (estimated)" foot={<>true {fmt(maxTrue)} % <EvalOnly /></>}>
        <Big>{fmt(maxEst)}</Big>
        <span className="font-label text-label-md text-dark-on-surface-variant">%</span>
        {loadTone !== "normal" && (
          <Badge tone={loadTone} icon="warning">
            {loadTone === "critical" ? "overload" : "high"}
          </Badge>
        )}
      </Tile>

      <Tile
        label={<>State estimation {err && <EvalOnly />}</>}
        foot={
          err
            ? `|V| RMSE ${fmt(err.vm_rmse_pu_all, 4)} pu (unmetered ${fmt(err.vm_rmse_pu_unmetered, 4)}) · loading RMSE ${fmt(err.loading_rmse_pct_all, 2)} pp`
            : `${frame.observability.n_measurements} measurements · ${frame.observability.n_states} states`
        }
      >
        {frame.se_status === "ok" ? (
          <Badge tone="normal" icon="check_circle">converged · {frame.se_iterations ?? "—"} it</Badge>
        ) : (
          <Badge tone="critical" icon="error">{frame.se_status}</Badge>
        )}
      </Tile>

      <Tile label="Sync (χ² test)" foot={sync ? `χ² ${fmt(sync.chi2)} vs ${fmt(sync.chi2_threshold)} · ${sync.degrees_of_freedom} dof` : "no estimate"}>
        {!sync ? (
          <Badge tone="unavailable" icon="help">unknown</Badge>
        ) : sync.status === "in_sync" ? (
          <Badge tone="normal" icon="sync">in sync</Badge>
        ) : (
          <Badge tone="high" icon="sync_problem">drifting</Badge>
        )}
      </Tile>

      <Tile
        label={`Look-ahead (+${ahead.horizon_min} min)`}
        foot={
          ahead.status === "ok"
            ? `forecast max loading ${fmt(ahead.forecast_max_loading_pct)} %${ahead.forecast_collapse ? " · no PF solution" : ""}`
            : ahead.status.replace("_", " ")
        }
      >
        {ahead.status !== "ok" || ahead.risk === null ? (
          <Badge tone="unavailable" icon="schedule">{ahead.status === "model_unavailable" ? "model unavailable" : "pending"}</Badge>
        ) : ahead.risk === "secure" ? (
          <Badge tone="normal" icon="verified_user">N-1 secure (top 3)</Badge>
        ) : (
          <Badge tone="critical" icon="crisis_alert">insecure</Badge>
        )}
      </Tile>
    </div>
  );
}
