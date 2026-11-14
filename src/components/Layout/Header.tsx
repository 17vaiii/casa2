// src/components/layout/Header.tsx
import { SEASON_LABELS } from "@api/types";

interface HeaderProps {
  season: "monsoon" | "post_monsoon" | "summer";
  onSeasonChange: (season: "monsoon" | "post_monsoon" | "summer") => void;
  intensity: number;
  onIntensityChange: (value: number) => void;
  theftAware: boolean;
  hydroMw: number;
  tieMw: number;
}

export function Header({
  season,
  onSeasonChange,
  intensity,
  onIntensityChange,
  theftAware,
  hydroMw,
  tieMw,
}: HeaderProps) {
  return (
    <header className="header">
      <div className="ribbon">
        <div className="ribbon-left">
          <span className="live-dot" aria-hidden="true"></span>
          <span style={{ fontWeight: 700, fontSize: "0.86rem", color: "#f8fafc", letterSpacing: "0.03em" }}>
            SHARAVATHI–BENGALURU CORRIDOR
          </span>
          <span className="pill">361 km · 400 kV DUAL CIRCUIT</span>
          <span className="pill pill-violet">DIGITAL TWIN</span>
        </div>
        <div className="ribbon-right">
          <span>⚡ <strong>39</strong> Buses · <strong>76</strong> Lines</span>
          <span>🌊 Linganamakki: <strong>1,035 MW</strong></span>
          <span>🔗 Nelamangala Tie: <strong>200 MW</strong></span>
          <span style={{ color: "#10b981", fontWeight: 600 }}>● SIMULATOR READY</span>
        </div>
      </div>

      <div className="grid-5 gap-3" style={{ marginTop: "0.5rem" }}>
        <div className="form-group">
          <label className="form-label">Operating Season</label>
          <select className="form-select" value={season} onChange={e => onSeasonChange(e.target.value as any)}>
            <option value="monsoon">{SEASON_LABELS.monsoon}</option>
            <option value="post_monsoon">{SEASON_LABELS.post_monsoon}</option>
            <option value="summer">{SEASON_LABELS.summer}</option>
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Hydro Dispatch</label>
          <div className="metric-value font-mono">{hydroMw} MW</div>
        </div>

        <div className="form-group">
          <label className="form-label">Grid Import</label>
          <div className="metric-value font-mono">{tieMw} MW</div>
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
          <div className="font-mono">{intensity}×</div>
        </div>

        <div className="form-group">
          <label className="form-label">Theft-Aware Mode</label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={theftAware}
              onChange={() => {}}
              disabled
            />
            <span className="toggle-slider"></span>
            <span className="toggle-label">{theftAware ? "Enabled" : "Disabled"}</span>
          </label>
        </div>
      </div>
    </header>
  );
}