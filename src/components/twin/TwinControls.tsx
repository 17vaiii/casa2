// src/components/twin/TwinControls.tsx
// Commands for the shared twin. Every command is queued and takes effect at the next tick.
import { useState } from "react";
import type { ReactNode } from "react";
import type { CorridorSection } from "@api/types";
import type { AckMessage, Command, ErrorMessage, Frame, Season } from "@api/twinTypes";
import { Card, buttonClass, inputClass, lineLabel } from "./format";

export interface Meter {
  index: number;
  label: string;
}

const SPEEDS = [1, 2, 5, 10, 20];
const SEASONS: Season[] = ["monsoon", "post_monsoon", "summer"];

interface Props {
  frame: Frame;
  sections: CorridorSection[];
  selected: number;
  meters: Meter[];
  send: (command: Command) => boolean;
  reply: AckMessage | ErrorMessage | null;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2 min-w-0">
      <legend className="font-label text-label-sm text-dark-outline mb-1">{title}</legend>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </fieldset>
  );
}

export function TwinControls({ frame, sections, selected, meters, send, reply }: Props) {
  const [season, setSeason] = useState<Season>(frame.season);
  const [meter, setMeter] = useState(12);
  const [factor, setFactor] = useState(1.5);
  const [unsent, setUnsent] = useState(false);
  const run = (command: Command) => setUnsent(!send(command));
  const inService = frame.line_in_service[selected];
  const factorValid = Number.isFinite(factor) && factor >= -10 && factor <= 10;

  return (
    <Card title="Controls" aside={<span className="font-mono text-mono-sm text-dark-outline">applied at the next tick</span>}>
      <Group title="Clock">
        <button
          type="button"
          className={buttonClass}
          onClick={() => run({ cmd: frame.mode === "live" ? "pause" : "resume" })}
        >
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">
            {frame.mode === "live" ? "pause" : "play_arrow"}
          </span>
          {frame.mode === "live" ? "Pause" : "Resume"}
        </button>
        <label className="inline-flex items-center gap-1.5 font-label text-label-md text-dark-on-surface-variant">
          Speed
          <select
            className={inputClass}
            value={SPEEDS.includes(frame.speed) ? frame.speed : ""}
            onChange={(e) => run({ cmd: "set_speed", x: Number(e.target.value) })}
          >
            {!SPEEDS.includes(frame.speed) && <option value="">{frame.speed}×</option>}
            {SPEEDS.map((x) => (
              <option key={x} value={x}>{`${x}×`}</option>
            ))}
          </select>
        </label>
        {frame.speed_achieved !== null && (
          <span className="font-mono text-mono-sm text-dark-outline">{`achieved ${frame.speed_achieved.toFixed(1)}×`}</span>
        )}
      </Group>

      <Group title="Reset">
        <select className={inputClass} value={season} onChange={(e) => setSeason(e.target.value as Season)} aria-label="Season">
          {SEASONS.map((s) => (
            <option key={s} value={s}>{s.replace("_", "-")}</option>
          ))}
        </select>
        <button type="button" className={buttonClass} onClick={() => run({ cmd: "reset", season })}>
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">restart_alt</span>
          Reset run
        </button>
      </Group>

      <Group title={`Switching · ${lineLabel(sections, selected)}`}>
        <button
          type="button"
          className={buttonClass}
          onClick={() => run({ cmd: inService ? "trip_line" : "restore_line", line: selected })}
        >
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">{inService ? "power_off" : "power"}</span>
          {inService ? "Trip line" : "Restore line"}
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() => run({ cmd: frame.tie_in_service ? "trip_tie" : "restore_tie" })}
        >
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">swap_horiz</span>
          {frame.tie_in_service ? "Trip state-grid tie" : "Restore tie"}
        </button>
      </Group>

      <Group title="Bad measurement">
        <select
          className={`${inputClass} max-w-full`}
          value={meter}
          onChange={(e) => setMeter(Number(e.target.value))}
          aria-label="Meter"
          disabled={meters.length === 0}
        >
          {meters.length === 0 && <option value={meter}>meters unavailable</option>}
          {meters.map((m) => (
            <option key={m.index} value={m.index}>{`${m.index} · ${m.label}`}</option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1.5 font-label text-label-md text-dark-on-surface-variant">
          ×
          <input
            type="number"
            step={0.1}
            min={-10}
            max={10}
            className={`${inputClass} w-20`}
            value={Number.isFinite(factor) ? factor : ""}
            onChange={(e) => setFactor(e.target.valueAsNumber)}
            aria-label="Factor"
          />
        </label>
        <button
          type="button"
          className={buttonClass}
          disabled={!factorValid || meters.length === 0}
          onClick={() => run({ cmd: "inject_bad_measurement", index: meter, factor })}
        >
          Inject
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={!frame.meter_faults.some((f) => f.index === meter)}
          onClick={() => run({ cmd: "inject_bad_measurement", index: meter, factor: 1 })}
        >
          Repair
        </button>
      </Group>
      {frame.meter_faults.length > 0 && (
        <ul className="font-mono text-mono-sm text-status-high">
          {frame.meter_faults.map((f) => (
            <li key={f.index}>{`fault: ${f.label} × ${f.factor}`}</li>
          ))}
        </ul>
      )}

      <p role="status" className="font-mono text-mono-sm text-dark-on-surface-variant min-h-4">
        {unsent
          ? "Not connected: command not sent."
          : reply?.type === "error"
          ? `Rejected: ${reply.detail.map((d) => d.msg).join("; ")}`
          : reply?.type === "ack"
          ? `Queued ${reply.cmd} · ${frame.pending_commands} pending`
          : ""}
      </p>
    </Card>
  );
}
