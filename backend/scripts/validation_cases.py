"""Matched operating conditions for the validation runner."""
from functools import lru_cache
from time import perf_counter

from cascadeguard.dashboard.data import hidden_load_vector
from cascadeguard.mitigation.baselines import greedy
from cascadeguard.mitigation.network import Actions, Event, build_state, evaluate_outcome
from cascadeguard.mitigation.service import _state, mitigation_request


@lru_cache(maxsize=3)
def truth_state(season):
    hidden = hidden_load_vector(season, 3.0, "true_ntl_ratio")
    if not hidden:
        raise ValueError("Missing synthetic ground truth for hidden demand")
    return build_state(season, hidden, label="truth")


def run_case(season, event):
    snapshot = dict(season=season, lines=event.lines, tie_loss=event.tie_loss,
                    theft_aware=False, intensity=3.0)
    state = _state(season, False, 3.0)
    start = perf_counter()
    response = mitigation_request(snapshot)
    elapsed = perf_counter() - start
    before, plan = response["before"], response["recommendation"]
    baseline = before if before["verified"] else greedy(state, event)
    cold = response if before["verified"] else mitigation_request(snapshot, use_retrieval=False)
    row = dict(season=season, state="scada", event=event.label, k=len(event.lines),
               lines=event.lines, tie_loss=event.tie_loss, before_cascade=before["cascade"],
               before_ufls_mw=before["ufls_mw"], before_max_loading_pct=before["max_loading_pct"],
               needs_mitigation=not before["verified"], opt_stage=response["stage"],
               opt_time_s=elapsed, actions=plan["actions"], retrieval_used=response["retrieval_used"],
               cold_stage=cold["stage"])
    for key, outcome in [("before", before), ("greedy", baseline), ("opt", plan),
                         ("cold", cold["recommendation"])]:
        row[key + "_lost_mw"] = outcome["total_lost_mw"]
        row[key + "_lost_pct"] = outcome["load_lost_pct"]
        row[key + "_verified"] = outcome["verified"]

    # Evaluate both plans on one fixed demand, including stable controls.
    paired = None
    if event.lines in ([0], [0, 1], []):
        truth = truth_state(season)
        aware = mitigation_request(dict(snapshot, theft_aware=True))
        paired = dict(season=season, event=event.label, intensity=3, true_hidden_mw=truth.hidden_mw,
                      estimated_hidden_mw=aware["hidden_load_mw"])
        for key, actions in [("no_action", {}), ("scada", plan["actions"]),
                             ("aware", aware["recommendation"]["actions"])]:
            replay = evaluate_outcome(truth, event, Actions.from_dict(actions))
            paired[key + "_verified_on_truth"] = replay["verified"]
            paired[key + "_lost_mw_on_truth"] = replay["total_lost_mw"]
    return row, paired


def sweep(jobs, quick=False):
    from joblib import Parallel, delayed
    from cascadeguard.mitigation import load_config
    from cascadeguard.mitigation.experiment import events_for
    from cascadeguard.mitigation.service import SEASONS

    cfg = load_config()
    count = len(_state("monsoon", False, 3.0).net.line)
    events = [] if quick else events_for(count, cfg, cfg.get("seed", 42))
    for control in (Event([0]), Event([0, 1]), Event([], True)):
        if control not in events:
            events.append(control)
    return Parallel(n_jobs=jobs, verbose=5)(
        delayed(run_case)(season, event) for season in SEASONS for event in events
    )
