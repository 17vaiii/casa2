"""Refine the monsoon threshold found in the coarse study. Run after stress_study."""
import json
from scripts.stress_study import OUT
from cascadeguard.mitigation.stress import rated, solve
from cascadeguard.mitigation.network import Actions, Event, evaluate_outcome
from scripts.stress_report import write_csv


def refine():
    event = Event([0])
    meter = rated("monsoon", 1.1, .55)
    meter_before, meter_plan, _ = solve(meter, event)
    assert meter_plan["verified"] and not Actions.from_dict(meter_plan["actions"]).count(0)
    rows = []
    # Vary the estimated correction independently at the same injected demand.
    for intensity in [i / 4 for i in range(0, 13)] + [5]:
        truth = rated("monsoon", 1.1, .55, intensity, "true_ntl_ratio")
        initial = evaluate_outcome(truth, event)
        assert evaluate_outcome(truth, Event())["verified"]
        for factor in (.75, 1., 1.25):
            view = rated("monsoon", 1.1, .55, intensity * factor)
            before, rec, stage = solve(view, event)
            acts = Actions.from_dict(rec["actions"]) if rec["verified"] else Actions()
            replay = evaluate_outcome(truth, event, acts)
            rows.append(dict(intensity=intensity, estimated_scale=factor,
                             actual_hidden_mw=truth.hidden_mw, estimated_hidden_mw=view.hidden_mw,
                             meter_peak=meter_before["max_loading_pct"], actual_peak=initial["max_loading_pct"],
                             aware_peak=before["max_loading_pct"], meter_verified=initial["verified"],
                             aware_verified=replay["verified"], meter_loss_mw=initial["total_lost_mw"],
                             aware_loss_mw=replay["total_lost_mw"], aware_stage=stage,
                             aware_actions=acts.as_dict()))
    OUT.mkdir(exist_ok=True)
    write_csv(OUT / "threshold.csv", rows)
    print(json.dumps([(r["intensity"], r["estimated_scale"], round(r["actual_peak"], 2),
                       r["aware_verified"], r["aware_stage"]) for r in rows if r["estimated_scale"] == 1]))


if __name__ == "__main__":
    refine()
