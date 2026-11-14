// src/components/forms/SimulationSettings.tsx
import { Expander } from "@components/ui";

interface SimulationSettingsProps {
  threshold: number;
  onThresholdChange: (value: number) => void;
  depth: number;
  onDepthChange: (value: number) => void;
  theftAware: boolean;
  onTheftAwareChange: (value: boolean) => void;
  intensity: number;
  onIntensityChange: (value: number) => void;
  tieImportMw?: number;
}

export function SimulationSettings({
  threshold,
  onThresholdChange,
  depth,
  onDepthChange,
  theftAware,
  onTheftAwareChange,
  intensity,
  onIntensityChange,
  tieImportMw,
}: SimulationSettingsProps) {
  return (
    <Expander title="⚙️ Simulation Settings" defaultOpen={false}>
      <div className="grid-2 gap-3">
        <div className="form-group">
          <label className="form-label">Overload Trip Threshold (%)</label>
          <input
            type="range"
            className="form-slider"
            min={80}
            max={150}
            step={5}
            value={threshold}
            onChange={e => onThresholdChange(Number(e.target.value))}
          />
          <div className="flex justify-between text-sm text-muted">
            <span>80%</span>
            <span className="font-mono">{threshold}%</span>
            <span>150%</span>
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Maximum Cascade Depth</label>
          <input
            type="range"
            className="form-slider"
            min={1}
            max={20}
            step={1}
            value={depth}
            onChange={e => onDepthChange(Number(e.target.value))}
          />
          <div className="flex justify-between text-sm text-muted">
            <span>1</span>
            <span className="font-mono">{depth}</span>
            <span>20</span>
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Hidden Load Multiplier</label>
          <input
            type="range"
            className="form-slider"
            min={1}
            max={5}
            step={0.5}
            value={intensity}
            onChange={e => onIntensityChange(Number(e.target.value))}
            disabled={!theftAware}
          />
          <div className="flex justify-between text-sm text-muted">
            <span>1.0×</span>
            <span className="font-mono">{intensity}×</span>
            <span>5.0×</span>
          </div>
        </div>

        <div className="form-group">
          <label className="form-label">Theft-Aware Mode</label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={theftAware}
              onChange={e => onTheftAwareChange(e.target.checked)}
            />
            <span className="toggle-slider"></span>
            <span className="toggle-label">
              {theftAware ? "Enabled (adds hidden load)" : "Disabled (SCADA only)"}
            </span>
          </label>
        </div>

        {tieImportMw !== undefined && (
          <div className="form-group">
            <label className="form-label">State-Grid Import</label>
            <div className="text-sm text-muted">
              {tieImportMw <= 0.01
                ? "Current modeled import: 0 MW"
                : `Current modeled import: ${tieImportMw.toFixed(1)} MW`}
            </div>
          </div>
        )}
      </div>
    </Expander>
  );
}