import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { compareStress } from "@api/client";
import type { StressSettings, StressActions, StressResponse } from "@api/types";
import { useCorridorSections } from "@hooks/useGridSimulation";
import "./stress.css";

const demo: StressSettings = { season: "monsoon", demand: 1.1, rating: .55, intensity: 3, section: 0, circuit: "A" };
const pct = (v: number | null) => v == null ? "Unavailable" : v.toFixed(2) + "%";
const verdict = {
  aware_only: "Only the theft-aware plan passed",
  meter_only: "Only the conventional plan passed",
  aware_lower: "Both passed · theft-aware lost less demand",
  meter_lower: "Both passed · conventional lost less demand",
  tie: "Both passed with equivalent loss",
  neither: "Neither plan passed verification",
  invalid_start: "The intact grid failed verification. Reduce demand or increase capacity.",
};

function describe(a: StressActions, eligible: boolean) {
  if (!eligible) return "Proposal failed its own checks. Replayed without intervention.";
  const changes = [
    ...(a.tie_delta_mw ? [(a.tie_delta_mw > 0 ? "Increase" : "Reduce") + " imports by " + Math.abs(a.tie_delta_mw).toFixed(3) + " MW"] : []),
    ...Object.entries(a.shed_mw).map(([bus, mw]) => "Shed " + mw.toFixed(3) + " MW at " + bus),
    ...a.open_lines.map(line => "Open line " + line),
    ...a.caps_off.map(name => "Switch off " + name),
  ];
  return changes.join(" · ") || "No intervention";
}

function Plan({ data, side, tie, step }: { data: StressResponse; side: "meter" | "aware"; tie: boolean; step: number }) {
  const aware = side === "aware";
  const ok = data[`${side}_ok`];
  const loading = data[`${side}_loading`];
  const replay = data[`${side}_replay_loading`];
  const trips = data[`${side}_trips`];
  const loss = data[`${side}_mw`];
  const ufls = data[`${side}_ufls_mw`];
  return <article className={ok ? "sc-pass" : "sc-fail"}>
    <header><h3>{aware ? "Theft-aware" : "Conventional"}</h3><strong>{ok ? "Verified" : "Failed verification"}</strong></header>
    <p>{aware ? "Meters + " + data.estimated_mw.toFixed(2) + " MW estimated hidden load" : "Meter readings only"}</p>
    <div className="sc-pair"><span>Predicted peak before action</span><b>{pct(loading)}</b></div>
    <div className="sc-action">{describe(data[`${side}_actions`], data[`${side}_approved`])}</div>
    <div className="sc-pair"><span>Actual peak after action</span><b>{pct(replay)}</b></div>
    <div className="sc-track" aria-hidden="true">
      <i style={{width: Math.min(100, (replay ?? 0) / 1.5) + "%"}} />
    </div>
    <div className="sc-threshold">100% trip limit</div>
    <div className="sc-events">
      {tie && <div>State-grid import lost</div>}
      {trips.filter(t => t.iteration <= step).map(t =>
        <div key={t.line}><small>Step {t.iteration}</small> Line {t.line} · {t.reason === "initial" ? "initial outage" : "overload trip at " + pct(t.loading_pct)}</div>
      )}
      {step >= Math.max(0, ...trips.map(t => t.iteration)) && <div className="sc-outcome">
        {tie ? "Tie-loss check" : trips.some(t => t.reason === "overload") ? "Cascade" : "No secondary trip"}
        {ufls > 0 && " · " + ufls.toFixed(2) + " MW automatic shedding"}
      </div>}
    </div>
    <div className="sc-loss"><span>Demand lost</span><b>{loss.toFixed(2)} <small>MW</small></b></div>
  </article>;
}

function Outcomes({ data, tie }: {data: StressResponse; tie: boolean}) {
  const last = Math.max(0, ...[...data.meter_trips, ...data.aware_trips].map(t => t.iteration));
  const [step, setStep] = useState(last);
  useEffect(() => {
    if (step >= last) return;
    const timer = window.setTimeout(() => setStep(s => s + 1), 1500);
    return () => window.clearTimeout(timer);
  }, [step, last]);
  return <>
    <section className="sc-summary" aria-live="polite">
      <div><h2>{verdict[data.result]}</h2>
        <p>{data.event} · {data.metered_mw.toFixed(2)} MW metered + {data.hidden_mw.toFixed(2)} MW hidden · Actual peak before action {pct(data.actual_loading)}</p>
      </div>
      {data.result !== "invalid_start" && <b>{Math.abs(data.saved_mw).toFixed(2)} MW
        <small>{data.saved_mw < -.01 ? "more lost with theft awareness" : data.saved_mw > .01 ? "less lost with theft awareness" : "difference in loss"}</small>
      </b>}
    </section>
    <div className="sc-heading"><span>Both plans replayed on the same {(data.metered_mw + data.hidden_mw).toFixed(2)} MW grid</span>
      {last > 0 && <button disabled={step < last} onClick={() => setStep(0)}>{step < last ? "Replaying…" : "Replay trips"}</button>}
    </div>
    <div className="sc-plans">
      <Plan data={data} side="meter" tie={tie} step={step}/>
      <Plan data={data} side="aware" tie={tie} step={step}/>
    </div>
  </>;
}

export function StressComparison() {
  const [settings, setSettings] = useState(demo);
  const sections = useCorridorSections();
  const { mutate, reset, isPending, data, error } = useMutation({ mutationFn: compareStress, retry: false });
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      mutate(demo);
    }
  }, [mutate]);
  function change(patch: Partial<StressSettings>) {
    reset();
    setSettings(current => ({ ...current, ...patch }));
  }
  return <div className="stress-compare">
    <div className="sc-heading">
      <Link to="/simulate">← Standard simulation</Link>
      <a href="/data/stress/index.html">Explore 900 study cases ↗</a>
    </div>
    <h2>Live stress comparison</h2>
    <p>Plan with different demand estimates, then check both responses against the same synthetic outage.</p>
    <fieldset disabled={isPending}>
      <div className="sc-controls">
        <label>Season<select value={settings.season} onChange={e => change({season:e.target.value as StressSettings["season"]})}>
          <option value="monsoon">Monsoon</option><option value="post_monsoon">Post-monsoon</option><option value="summer">Summer</option>
        </select></label>
        <label>Demand<select value={settings.demand} onChange={e => change({demand:Number(e.target.value)})}>
          {[.9, 1, 1.1].map(v => <option key={v} value={v}>{Math.round(v*100)}%</option>)}
        </select></label>
        <label>Circuit capacity<select value={settings.rating} onChange={e => change({rating:Number(e.target.value)})}>
          {[.4,.5,.55,.6,1].map(v => <option key={v} value={v}>{Math.round(v*100)}% · {(1.6*v).toFixed(2)} kA</option>)}
        </select></label>
        <label>Hidden load<select value={settings.intensity} onChange={e => change({intensity:Number(e.target.value)})}>
          {Array.from({length:21},(_,i)=>i/4).map(v => <option key={v} value={v}>{v}×</option>)}
        </select></label>
        <label>Section<select disabled={settings.circuit === "Tie"} value={settings.section} onChange={e => change({section:Number(e.target.value)})}>
          {Array.from({length:38}, (_,i) => <option key={i} value={i}>{i}{sections[i] ? " · " + sections[i].km_from + "–" + sections[i].km_to + " km" : ""}</option>)}
        </select></label>
        <label>Outage<select value={settings.circuit} onChange={e => change({circuit:e.target.value as StressSettings["circuit"]})}>
          <option value="A">Circuit A</option><option value="B">Circuit B</option><option value="Both">Both circuits</option><option value="Tie">Grid tie</option>
        </select></label>
      </div>
      <div className="sc-buttons">
        <button className="sc-run" onClick={() => mutate(settings)}>{isPending ? "Simulating…" : "Run comparison"}</button>
        <button onClick={() => {setSettings(demo);mutate(demo);}}>Run 350.33 MW preset</button>
        <button onClick={() => {const control = {...settings, intensity:0};setSettings(control);mutate(control);}}>Run without hidden load</button>
      </div>
    </fieldset>
    {isPending && <p role="status">Solving AC power flows and verifying both plans…</p>}
    {error && <p role="alert">Comparison failed. {error.message}</p>}
    {!isPending && !data && !error && <p role="status">Settings changed. Run comparison to calculate new results.</p>}
    {data && <Outcomes data={data} tie={settings.circuit === "Tie"}/>}
    <footer>Simulated advisory results only. Capacity scales all circuit current limits. Hidden load multiplies substation loss estimates, not the percentage of theft. Verification includes voltage, loading and generation constraints.</footer>
  </div>;
}
