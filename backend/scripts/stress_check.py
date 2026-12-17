"""Check public stress results against baseline controls and the refined study."""
import csv
import json
from itertools import product
from math import isclose

from scripts.stress_study import DEMAND, RATINGS, INTENSITY, EVENTS, SEASONS, OUT
from cascadeguard.mitigation.stress import classify


def check():
    rows = json.loads((OUT / "cases.json").read_text())
    keys = {(r["season"], r["demand"], r["rating"], r["intensity"], r["event"]) for r in rows}
    expected = set(product(SEASONS, DEMAND, RATINGS, INTENSITY, [e.label for e in EVENTS]))
    assert keys == expected and len(rows) == len(expected), "Missing or duplicate scenarios"
    standard = {(r["season"], r["event"]): r for r in
                json.loads((OUT.parent / "mitigation_results.json").read_text())}
    controls = 0
    for r in rows:
        assert classify(r) == r["result"]
        assert isclose(r["meter_mw"] - r["aware_mw"], r["saved_mw"], abs_tol=.001)
        if not r["intensity"]:
            assert r["hidden_mw"] == r["estimated_mw"] == 0
            assert r["meter_actions"] == r["aware_actions"]
            assert r["meter_ok"] == r["aware_ok"] and abs(r["saved_mw"]) < .01
            if r["demand"] == r["rating"] == 1:
                ref = standard[r["season"], r["event"]]
                assert isclose(r["initial_mw"], ref["before_lost_mw"], abs_tol=.01)
                assert isclose(r["meter_mw"], ref["opt_lost_mw"], abs_tol=.01)
                assert r["meter_ok"] == ref["opt_verified"]
                controls += 1
    focus = {r["intensity"]: r for r in rows if r["season"] == "monsoon"
             and r["demand"] == 1.1 and r["rating"] == .55 and r["event"] == "N-1 [0]"}
    with (OUT / "threshold.csv").open() as stream:
        fine = list(csv.DictReader(stream))
    assert len(fine) == 42
    overlap = 0
    for row in fine:
        ref = focus.get(float(row["intensity"]))
        if ref and float(row["estimated_scale"]) == 1:
            assert isclose(float(row["actual_peak"]), ref["actual_loading"], abs_tol=.001)
            for method in ("meter", "aware"):
                assert isclose(float(row[method + "_loss_mw"]), ref[method + "_mw"], abs_tol=.01)
                assert row[method + "_verified"] == str(ref[method + "_ok"])
            overlap += 1
    assert overlap == len(INTENSITY)
    print(f"{len(rows)} unique trials, {controls} matched baseline controls, {overlap} matched refinement controls.")


if __name__ == "__main__":
    check()
