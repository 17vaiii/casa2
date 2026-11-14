// src/components/panels/CascadeSequenceTable.tsx
import { Card } from "@components/ui";
import type { MitigateResponse } from "@api/types";

interface CascadeSequenceTableProps {
  mitigation: MitigateResponse;
  currentStep: number;
  onStepChange: (step: number) => void;
}

export function CascadeSequenceTable({ mitigation, currentStep, onStepChange }: CascadeSequenceTableProps) {
  const sequence = mitigation.before.trip_sequence;

  if (!sequence.length) {
    return (
      <Card>
        <p className="text-muted">Run a grid simulation to populate the chronological trip sequence.</p>
      </Card>
    );
  }

  return (
    <Card>
      <h4 className="mb-3">📋 Cascade Event Sequence (Relay Trips)</h4>

      <table className="data-table">
        <thead>
          <tr>
            <th>Step</th>
            <th>Line</th>
            <th>Name</th>
            <th>Cause</th>
            <th>Loading %</th>
          </tr>
        </thead>
        <tbody>
          {sequence.map((step, i) => (
            <tr key={i} style={{ background: i === currentStep ? "rgba(56, 189, 248, 0.1)" : "" }}>
              <td>{step.iteration}</td>
              <td className="font-mono">{step.line_idx}</td>
              <td>{step.name}</td>
              <td>{step.reason}</td>
              <td>{step.loading_pct?.toFixed(1) || "N/A"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {sequence.length > 1 && (
        <div className="mt-3">
          <label className="form-label">Highlight Trip Event</label>
          <input
            type="range"
            className="form-slider"
            min={0}
            max={sequence.length - 1}
            step={1}
            value={currentStep}
            onChange={e => onStepChange(Number(e.target.value))}
          />
          <p className="text-sm text-muted mt-1">
            Trip event {currentStep + 1} of {sequence.length} ·
            cascade round {sequence[currentStep].iteration} ·
            line {sequence[currentStep].line_idx} {sequence[currentStep].name} ·
            {sequence[currentStep].reason} ·
            loading {sequence[currentStep].loading_pct?.toFixed(1) || "N/A"}
          </p>
        </div>
      )}
    </Card>
  );
}