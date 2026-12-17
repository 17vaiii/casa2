"""Matched plan comparison on one simulated demand state, shared by HTTP and batch studies."""
import copy
from functools import lru_cache

from cascadeguard.dashboard.data import hidden_load_vector
from cascadeguard.mitigation.network import Actions, Event, build_state, evaluate_outcome
from cascadeguard.mitigation.service import _case_library
from cascadeguard.retrieval.warm_start import warm_mitigate


@lru_cache(maxsize=12)
def operating_point(season, demand, intensity, column):
    hidden = hidden_load_vector(season, intensity, column) if intensity else None
    if intensity and not hidden:
        raise ValueError("Missing substation loss ratios")
    for item in hidden or []:
        item["hidden_load_mw"] *= demand

    return build_state(season, hidden, label=column, demand_scale=demand)


def rated(season, demand, rating, intensity=0, column="est_ntl_ratio"):
    state = copy.deepcopy(operating_point(season, demand, intensity, column))
    # Ampacity affects loading and protection, not the pre-event AC solution.
    state.net.line["max_i_ka"] *= rating
    state.net.res_line["loading_percent"] /= rating
    return state


def solve(state, event):
    before = evaluate_outcome(state, event)
    if before["verified"]:
        return before, before, "no_action_needed"
    library = _case_library()
    if not library or not library.cases:
        raise ValueError("Live retrieval library missing")
    plan = warm_mitigate(state, event, library, k=3, before=before)
    return before, plan["recommendation"], plan["stage"]


def classify(row):
    if not row["intact_ok"]:
        return "invalid_start"
    a, b = row["aware_ok"], row["meter_ok"]
    if a != b:
        return "aware_only" if a else "meter_only"
    if not a:
        return "neither"
    delta = row["saved_mw"]
    return "aware_lower" if delta > .01 else "meter_lower" if delta < -.01 else "tie"


def compare(meter, truth, aware, event, *, ordinary=None, intact=None, details=False):
    ordinary = ordinary or solve(meter, event)
    intact = intact or evaluate_outcome(truth, Event())
    initial = evaluate_outcome(truth, event) if truth is not meter else ordinary[0]
    estimated = solve(aware, event) if aware is not meter else ordinary
    row = dict(event=event.label, metered_mw=meter.total_load_mw, hidden_mw=truth.hidden_mw,
               estimated_mw=aware.hidden_mw, intact_ok=intact["verified"],
               initial_mw=initial["total_lost_mw"], initial_ok=initial["verified"],
               initial_cascade=initial["cascade"], actual_loading=initial["max_loading_pct"])
    for name, (before, rec, stage) in (("meter", ordinary), ("aware", estimated)):
        # Reject locally unverified proposals. Evaluate identical no-action fallback.
        actions = Actions.from_dict(rec["actions"]) if rec["verified"] else Actions()
        replay = evaluate_outcome(truth, event, actions) if actions.count(0) else initial
        row.update({name + "_loading": before["max_loading_pct"], name + "_stage": stage,
                    name + "_approved": rec["verified"], name + "_actions": actions.as_dict(),
                    name + "_ok": replay["verified"], name + "_mw": replay["total_lost_mw"],
                    name + "_cascade": replay["cascade"]})
        if details:
            row[name + "_trips"] = replay["trip_sequence"]
            row[name + "_replay_loading"] = replay["max_loading_pct"]
            row[name + "_ufls_mw"] = replay["ufls_mw"]
    row["saved_mw"] = row["meter_mw"] - row["aware_mw"]
    row["result"] = classify(row)
    return row


def run_live(season, demand, rating, intensity, event):
    meter = rated(season, demand, rating)
    truth = rated(season, demand, rating, intensity, "true_ntl_ratio") if intensity else meter
    aware = rated(season, demand, rating, intensity) if intensity else meter
    return compare(meter, truth, aware, event, details=True)
