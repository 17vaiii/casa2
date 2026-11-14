// src/components/forms/ContingencyForm.tsx
import { useState, useEffect } from "react";
import { Button, Card, Expander } from "@components/ui";
import type { CorridorSection } from "@api/types";

interface ContingencyFormProps {
  sections: CorridorSection[];
  selectedLine?: number | null;
  onSubmit: (lines: number[], tieLoss: boolean) => void;
  onReset: () => void;
  disabled?: boolean;
}

export function ContingencyForm({ sections, selectedLine, onSubmit, onReset, disabled }: ContingencyFormProps) {
  const [circuit, setCircuit] = useState<"A" | "B" | "A+B" | "none">("A");
  const [tieLoss, setTieLoss] = useState(false);
  const [sectionIdx, setSectionIdx] = useState(0);

  // Auto-select section from selected line
  useEffect(() => {
    if (selectedLine !== null) {
      const section = sections.find(s => s.line_a === selectedLine || s.line_b === selectedLine);
      if (section) setSectionIdx(section.section);
    }
  }, [selectedLine, sections]);

  const currentSection = sections[sectionIdx];
  const lines = circuit === "A" ? [currentSection?.line_a].filter(Boolean) as number[] :
                circuit === "B" ? [currentSection?.line_b].filter(Boolean) as number[] :
                circuit === "A+B" ? [currentSection?.line_a, currentSection?.line_b].filter(Boolean) as number[] :
                [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(lines, tieLoss);
  };

  return (
    <form onSubmit={handleSubmit} className="grid-2 gap-3">
      <div className="form-group">
        <label className="form-label">Trip Section</label>
        <select
          className="form-select"
          value={sectionIdx}
          onChange={e => setSectionIdx(Number(e.target.value))}
          disabled={disabled}
        >
          {sections.map(s => (
            <option key={s.section} value={s.section}>
              S{s.section}: {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="form-group">
        <label className="form-label">Circuits</label>
        <div className="radio-group">
          {["A", "B", "A+B", "none"].map(c => (
            <label key={c} className="radio-item" style={{ flex: 1 }}>
              <input
                type="radio"
                value={c}
                checked={circuit === c}
                onChange={e => setCircuit(e.target.value as typeof circuit)}
                disabled={disabled}
              />
              <span className="radio-label text-center">{c === "A+B" ? "A + B (N-2)" : c}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="form-group">
        <label className="form-label">Tie Line</label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={tieLoss}
            onChange={e => setTieLoss(e.target.checked)}
            disabled={disabled}
          />
          <span className="toggle-slider"></span>
          <span className="toggle-label">{tieLoss ? "Lose state-grid tie" : "Keep tie"}</span>
        </label>
      </div>

      <div className="form-group">
        <label className="form-label">&nbsp;</label>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <Button type="submit" variant="primary" fullWidth disabled={disabled || lines.length === 0 && !tieLoss}>
            Simulate
          </Button>
          <Button type="button" variant="secondary" fullWidth onClick={onReset} disabled={disabled}>
            Reset
          </Button>
        </div>
      </div>

      <Expander title="Selected Contingency" defaultOpen>
        <div className="font-mono text-sm">
          {lines.length > 0 ? (
            <>
              Lines: {lines.map(l => <code key={l} className="mx-1">{l}</code>)}
              {circuit === "A+B" && <span className="ml-2">(N-2)</span>}
            </>
          ) : (
            <span className="text-muted">No lines selected</span>
          )}
          {tieLoss && <span className="ml-2 badge badge-warning">Tie Loss</span>}
        </div>
      </Expander>
    </form>
  );
}