// src/components/twin/ForkPanel.tsx
// What-if: fork the estimated state, get P5's plan for an event, and apply it only if verified.
import { useState } from "react";
import type { ReactNode } from "react";
import type { CorridorSection } from "@api/types";
import type { ApplyResult, Command, Fork, Frame, Outcome } from "@api/twinTypes";
import { Badge, Card, buttonClass, fmt, lineLabel } from "./format";

const CHECK_LABEL: Record<string, string> = {
  converged: "power flow converges",
  no_overload: "no line above 100 %",
  voltage_in_band: "voltages in band",
  hydro_within_limit: "hydro within its limit",
  no_unserved_load: "no unserved load beyond the shed",
};

function Verified({ label, ok }: { label: string; ok: boolean | null }) {
  if (ok === null) return <Badge tone="unavailable" icon="help">{`${label}: n/a`}</Badge>;
  return ok ? (
    <Badge tone="normal" icon="verified">{`${label}: verified`}</Badge>
  ) : (
    <Badge tone="critical" icon="cancel">{`${label}: not verified`}</Badge>
  );
}

function OutcomeRow({ name, outcome, limit }: { name: string; outcome: Outcome | null; limit: number | null }) {
  if (!outcome) return null;
  return (
    <tr className="border-t border-dark-outline-variant">
      <td className="py-1 pr-2 font-label text-label-md text-dark-on-surface-variant">{name}</td>
      <td className="pr-2">{fmt(outcome.total_lost_mw, 0)}</td>
      <td className="pr-2">{fmt(outcome.max_loading_pct)}</td>
      <td className="pr-2">{`${fmt(outcome.hydro_mw, 0)} / ${fmt(limit, 0)}`}</td>
      <td>{outcome.verified ? "yes" : "no"}</td>
    </tr>
  );
}

function ForkView({ fork, onApply }: { fork: Fork; onApply: () => void }): ReactNode {
  if (fork.status === "pending") {
    return <p className="font-body text-body-sm text-dark-on-surface-variant">{`${fork.fork_id}: computing (from ${fork.sim_time})…`}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-mono-sm text-dark-outline">{`${fork.fork_id} · from ${fork.sim_time} · ${fork.stage ?? fork.status}`}</span>
        <Verified label="P5, nominal state" ok={fork.verified_nominal} />
        <Verified label="twin's estimated state" ok={fork.verified_on_twin} />
      </div>
      {fork.action_text.length > 0 && (
        <ul className="list-disc pl-5 font-body text-body-sm text-dark-on-surface">
          {fork.action_text.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      {(fork.twin_before || fork.twin_after) && (
        <table className="w-full font-mono text-mono-sm text-dark-on-surface text-left">
          <thead className="text-dark-outline">
            <tr>
              <th className="py-1 pr-2 font-normal">On the fork</th>
              <th className="pr-2 font-normal">lost MW</th>
              <th className="pr-2 font-normal">max %</th>
              <th className="pr-2 font-normal">hydro / limit MW</th>
              <th className="font-normal">ok</th>
            </tr>
          </thead>
          <tbody>
            <OutcomeRow name="event, no action" outcome={fork.twin_before} limit={fork.hydro_max_mw} />
            <OutcomeRow name="event + plan" outcome={fork.twin_after} limit={fork.hydro_max_mw} />
          </tbody>
        </table>
      )}
      {fork.refusal && <p className="font-body text-body-sm text-status-high">{fork.refusal}</p>}
      <div>
        <button type="button" className={buttonClass} disabled={!fork.apply_allowed} onClick={onApply}>
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">task_alt</span>
          Apply to grid
        </button>
      </div>
    </div>
  );
}

function ApplyView({ result }: { result: ApplyResult }) {
  if (result.status === "refused") {
    return <p className="font-body text-body-sm text-status-high">{`Apply ${result.fork_id} refused: ${result.reason}`}</p>;
  }
  const { before, after } = result;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-mono-sm text-dark-outline">{`${result.fork_id} applied at tick ${result.tick}`}</span>
        {result.worked ? (
          <Badge tone="normal" icon="check_circle">worked on the grid</Badge>
        ) : (
          <Badge tone="critical" icon="error">did not work</Badge>
        )}
      </div>
      {before && after && (
        <p className="font-mono text-mono-sm text-dark-on-surface-variant">
          {`hydro ${fmt(before.hydro_mw, 0)} → ${fmt(after.hydro_mw, 0)} MW · shed ${fmt(before.shed_load_mw, 0)} → ${fmt(after.shed_load_mw, 0)} MW · max loading ${fmt(before.max_loading_pct)} → ${fmt(after.max_loading_pct)} %`}
        </p>
      )}
      <ul className="flex flex-wrap gap-1.5">
        {Object.entries(result.checks).map(([key, ok]) => (
          <li key={key}>
            <Badge tone={ok ? "normal" : "critical"} icon={ok ? "check" : "close"}>
              {CHECK_LABEL[key] ?? key}
            </Badge>
          </li>
        ))}
      </ul>
      {result.audit_id && <span className="font-mono text-mono-sm text-dark-outline">{`audit ${result.audit_id}`}</span>}
    </div>
  );
}

export function ForkPanel({
  frame,
  sections,
  selected,
  send,
}: {
  frame: Frame;
  sections: CorridorSection[];
  selected: number;
  send: (command: Command) => boolean;
}) {
  const [withLine, setWithLine] = useState(true);
  const [tieLoss, setTieLoss] = useState(false);
  const fork = frame.fork;
  const canFork = (withLine || tieLoss) && frame.se_status === "ok";

  return (
    <Card title="What-if fork">
      <p className="font-body text-body-sm text-dark-on-surface-variant">
        Copies the twin's estimated state and asks the mitigation planner for this event. The live twin is not changed.
        Apply is enabled only when the plan is verified on both the nominal and the estimated state.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 font-label text-label-md text-dark-on-surface">
          <input type="checkbox" checked={withLine} onChange={(e) => setWithLine(e.target.checked)} />
          {`Outage: ${lineLabel(sections, selected)}`}
        </label>
        <label className="inline-flex items-center gap-1.5 font-label text-label-md text-dark-on-surface">
          <input type="checkbox" checked={tieLoss} onChange={(e) => setTieLoss(e.target.checked)} />
          Loss of the state-grid tie
        </label>
        <button
          type="button"
          className={buttonClass}
          disabled={!canFork}
          onClick={() => send({ cmd: "fork", lines: withLine ? [selected] : [], tie_loss: tieLoss })}
        >
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">call_split</span>
          Fork
        </button>
      </div>
      {fork && <ForkView fork={fork} onApply={() => send({ cmd: "apply", fork_id: fork.fork_id })} />}
      {frame.last_apply && <ApplyView result={frame.last_apply} />}
    </Card>
  );
}
