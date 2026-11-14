// src/components/forms/TheftInjectionForm.tsx
import { useState, useEffect } from "react";
import { Button, Card, Expander, Alert, MetricCard } from "@components/ui";
import { SUBSTATIONS, THEFT_TYPES } from "@api/types";

interface TheftInjectionFormProps {
  feederSummary?: Array<{ node_id: string }>;
  onInject: (params: {
    feederId: string;
    theftType: string;
    intensity: number;
    duration: number;
    affected: number;
    startDay: number;
    startDate: string;
  }) => void;
  loading?: boolean;
  result?: any;
}

export function TheftInjectionForm({ feederSummary, onInject, loading, result }: TheftInjectionFormProps) {
  const [substation, setSubstation] = useState("NELAMANGALA");
  const [feederId, setFeederId] = useState("");
  const [theftType, setTheftType] = useState("meter_bypass");
  const [intensity, setIntensity] = useState(1.0);
  const [duration, setDuration] = useState(10);
  const [affected, setAffected] = useState(3);
  const [startDay, setStartDay] = useState(23);
  const [startDate, setStartDate] = useState("2025-04-15");

  const stations = Object.keys(SUBSTATIONS);
  const feederChoices = feederSummary
    ?.filter(f => f.node_id.startsWith(substation + "_"))
    .map(f => f.node_id) || [`${substation}_F00`];

  useEffect(() => {
    if (!feederChoices.includes(feederId)) {
      setFeederId(feederChoices[0] || "");
    }
  }, [substation, feederChoices, feederId]);

  const handleInject = (e: React.FormEvent) => {
    e.preventDefault();
    onInject({ feederId, theftType, intensity, duration, affected, startDay, startDate });
  };

  return (
    <Expander title="🔬 Synthetic Theft Injection & Detection Lab" defaultOpen={false}>
      <form onSubmit={handleInject} className="grid-4 gap-3">
        <div className="form-group">
          <label className="form-label">Corridor Substation</label>
          <select className="form-select" value={substation} onChange={e => setSubstation(e.target.value)}>
            {stations.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Feeder</label>
          <select className="form-select" value={feederId} onChange={e => setFeederId(e.target.value)}>
            {feederChoices.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Theft Pattern</label>
          <select className="form-select" value={theftType} onChange={e => setTheftType(e.target.value)}>
            {Object.entries(THEFT_TYPES).map(([label, value]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Intensity</label>
          <input type="range" className="form-slider" min={0.5} max={2} step={0.1} value={intensity} onChange={e => setIntensity(Number(e.target.value))} />
          <div className="font-mono">{intensity.toFixed(1)}</div>
        </div>

        <div className="form-group">
          <label className="form-label">Duration (days)</label>
          <input type="range" className="form-slider" min={7} max={20} step={1} value={duration} onChange={e => setDuration(Number(e.target.value))} />
          <div className="font-mono">{duration}</div>
        </div>

        <div className="form-group">
          <label className="form-label">Affected Consumers</label>
          <input type="range" className="form-slider" min={1} max={8} step={1} value={affected} onChange={e => setAffected(Number(e.target.value))} />
          <div className="font-mono">{affected}</div>
        </div>

        <div className="form-group">
          <label className="form-label">Start Day</label>
          <input type="range" className="form-slider" min={23} max={25} step={1} value={startDay} onChange={e => setStartDay(Number(e.target.value))} />
          <div className="font-mono">{startDay}</div>
        </div>

        <div className="form-group">
          <label className="form-label">Timeline Start Date</label>
          <input type="date" className="form-input" value={startDate} onChange={e => setStartDate(e.target.value)} />
        </div>

        <div className="form-group" style={{ gridColumn: "1 / -1" }}>
          <Button type="submit" variant="primary" fullWidth loading={loading}>
            Inject and Run Theft Detection
          </Button>
        </div>
      </form>

      {result && (
        <Card className="mt-3" hover={false}>
          <h4 className="mb-2">🔬 Injected Scenario: <code>{result.feeder}</code> · {result.type.replace("_", " ").title()}</h4>
          <p className="text-sm text-muted mb-3">Substation: <strong>{result.substation}</strong> · Duration: <strong>{result.duration} days</strong> · Affected: <strong>{result.affected}</strong></p>

          <div className="grid-4 gap-3 mb-3">
            <MetricCard label="Feeder Input" value={`${result.input_mwh.toFixed(2)} MWh`} />
            <MetricCard label="Metered" value={`${result.metered_mwh.toFixed(2)} MWh`} />
            <MetricCard label="Technical Loss" value={`${result.technical_mwh.toFixed(2)} MWh`} />
            <MetricCard
              label="Residual (Hidden Load)"
              value={`${result.residual_mwh.toFixed(2)} MWh`}
              delta="Suspected hidden load"
              deltaColor="negative"
            />
          </div>

          <Alert variant="info">
            📊 Distribution Anomaly Z-Score: <strong>{result.summary?.z?.toFixed(2)}</strong> ·
            Detection Time: <code>{result.start_timestamp}</code> ·
            Audit ID: <code>{result.audit_id?.slice(0, 12)}</code>
          </Alert>

          {result.scored?.leads?.length > 0 && (
            <div className="mt-3">
              <strong>Top Suspected Consumers:</strong>
              <table className="data-table mt-2">
                <thead>
                  <tr>
                    <th>Rank</th><th>Consumer (hashed)</th><th>Score</th><th>Confidence</th><th>Reasons</th>
                  </tr>
                </thead>
                <tbody>
                  {result.scored.leads.slice(0, 10).map((lead: any) => (
                    <tr key={lead.rank}>
                      <td>{lead.rank}</td>
                      <td className="font-mono">{lead.consumer_ref}</td>
                      <td>{lead.score.toFixed(3)}</td>
                      <td>{lead.confidence}</td>
                      <td>{lead.reason_codes.map((r: any) => r.code).join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-sm text-success mt-2">{result.scored.leads[0].summary}</p>
            </div>
          )}
        </Card>
      )}
    </Expander>
  );
}