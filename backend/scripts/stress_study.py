"""Paired synthetic stress study. Run from backend with python -B -m scripts.stress_study."""
import argparse
import json
import os
from itertools import product
from pathlib import Path

from cascadeguard.mitigation.network import Event, evaluate_outcome
from cascadeguard.mitigation.service import SEASONS
from cascadeguard.mitigation.stress import rated, solve, compare

DEMAND = (.9, 1., 1.1)
RATINGS = (.4, .5, .55, .6, 1.)
INTENSITY = (0, 1, 3, 5)
EVENTS = [Event([i]) for i in (0, 22, 44, 66)] + [Event([], True)]
OUT = Path(__file__).resolve().parents[2] / "public/data/stress"


def block(season, demand, rating):
    meter = rated(season, demand, rating)
    meter_plans = [solve(meter, event) for event in EVENTS]
    rows = []
    for intensity in INTENSITY:
        truth = rated(season, demand, rating, intensity, "true_ntl_ratio") if intensity else meter
        aware = rated(season, demand, rating, intensity) if intensity else meter
        intact = evaluate_outcome(truth, Event())
        for event, ordinary in zip(EVENTS, meter_plans):
            outcome = compare(meter, truth, aware, event, ordinary=ordinary, intact=intact)
            rows.append(dict(season=season, demand=demand, rating=rating, intensity=intensity, **outcome))
    cache = OUT.parents[2] / "backend/build/stress"
    cache.mkdir(parents=True, exist_ok=True)
    (cache / f"{season}_{demand}_{rating}.json").write_text(json.dumps(rows, allow_nan=False))
    return rows


def main():
    from joblib import Parallel, delayed
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=3)
    args = parser.parse_args()
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    blocks = Parallel(n_jobs=args.jobs, backend="loky", verbose=10, batch_size=1)(
        delayed(block)(*case) for case in product(SEASONS, DEMAND, RATINGS))
    rows = [r for group in blocks for r in group]
    assert len(rows) == len(SEASONS)*len(DEMAND)*len(RATINGS)*len(INTENSITY)*len(EVENTS)
    assert all(r["meter_ok"] == r["aware_ok"] and abs(r["saved_mw"]) < .01
               for r in rows if not r["intensity"])
    OUT.mkdir(exist_ok=True)
    (OUT / "cases.json").write_text(json.dumps(rows, allow_nan=False), encoding="utf8")
    from scripts.stress_report import report
    report(OUT, rows)


if __name__ == "__main__":
    # Workers on Windows must import cached functions by their module name.
    from scripts.stress_study import main as run
    run()
