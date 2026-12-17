"""Headless digital-twin experiments with fixed seeds.

Writes one JSON file per experiment to ``backend/data/processed/twin/``. Run from ``backend/``:

    python scripts/twin_experiments.py                    # everything (tens of minutes)
    python scripts/twin_experiments.py --only se_error    # one experiment

Experiments: se_error, bad_data, false_alarms, lookahead, latency, theft (exploratory).
Ground truth (the simulated grid) is read here for evaluation only, never by the twin model.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import platform
import subprocess
import sys
import time
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cascadeguard.twin.engine import CorridorTwin, TwinConfig  # noqa: E402
from cascadeguard.twin.estimator import VIRTUAL_INDEX  # noqa: E402
from cascadeguard.twin.measurements import MIN_SIGMA_MW, NoiseModel, channel_value, meters  # noqa: E402
from cascadeguard.twin.sync import check_sync  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]
OUT = BACKEND / "data" / "processed" / "twin"
NO_GNN = BACKEND / "data" / "models" / "none.pt"     # missing on purpose: no look-ahead, no torch import
NEVER = 10**9                                       # lookahead_every that never fires
SEASONS = ("monsoon", "post_monsoon", "summer")
SE_KEYS = ("vm_rmse_pu_all", "vm_rmse_pu_unmetered", "loading_rmse_pct_all", "loading_rmse_pct_unmetered")


def stats(values: list[float]) -> dict[str, float | int | None]:
    if not values:
        return {"n": 0, "mean": None, "p50": None, "p95": None, "max": None}
    a = np.asarray(values, dtype=float)
    return {"n": int(a.size), "mean": float(a.mean()), "p50": float(np.percentile(a, 50)),
            "p95": float(np.percentile(a, 95)), "max": float(a.max())}


def rate(hits: int, total: int) -> dict[str, float | int | None]:
    return {"hits": hits, "total": total, "rate": hits / total if total else None}


def provenance() -> dict[str, Any]:
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=BACKEND, capture_output=True, text=True).stdout.strip()
    return {"generated_by": "backend/scripts/twin_experiments.py",
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "git_commit": git("rev-parse", "--short", "HEAD"),
            "twin_code_modified": bool(git("status", "--porcelain", "--", "cascadeguard/twin", "scripts")),
            "python": platform.python_version(), "machine": platform.processor() or platform.machine()}


def write(name: str, payload: dict[str, Any]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}.json"
    path.write_text(json.dumps({"experiment": name, **provenance(), **payload}, indent=2), encoding="utf-8")
    print(f"wrote {path.relative_to(BACKEND)}")


def headless(**overrides: Any) -> CorridorTwin:
    config = {"lookahead_every": NEVER, "checkpoint": NO_GNN, **overrides}
    return CorridorTwin(TwinConfig(**config))


# --- 1. state-estimation error vs noise and dropout -------------------------------------------

def se_error(ticks: int) -> None:
    """A full day per run (one tick per hour). Noise level L: sigma_PQ = L, sigma_V = L / 2."""
    runs = []
    for s_i, season in enumerate(SEASONS):
        for level in (0.01, 0.02, 0.05):
            for dropout in (0.0, 0.1, 0.2):
                seed = 1000 + 100 * s_i + int(level * 1000) + int(dropout * 10)
                twin = headless(season=season, seed=seed, minutes_per_tick=60, start_minute=0,
                                noise=NoiseModel(sigma_v=level / 2, sigma_pq=level, dropout=dropout))
                frames = [twin.step() for _ in range(ticks)]
                ok = [f for f in frames if f["se_status"] == "ok"]
                runs.append({"season": season, "noise_level": level, "dropout": dropout, "seed": seed,
                             "ticks": ticks, "status_counts": {k: sum(f["se_status"] == k for f in frames)
                                                               for k in ("ok", "unobservable", "diverged")},
                             "metrics": {k: stats([f["se_error"][k] for f in ok]) for k in SE_KEYS}})
                print(f"  se_error {season} L={level} d={dropout}: {runs[-1]['status_counts']}")
    pooled = []
    for level in (0.01, 0.02, 0.05):
        for dropout in (0.0, 0.1, 0.2):
            group = [r for r in runs if r["noise_level"] == level and r["dropout"] == dropout]
            pooled.append({"noise_level": level, "dropout": dropout,
                           "ok_ticks": sum(r["status_counts"]["ok"] for r in group),
                           "ticks": sum(r["ticks"] for r in group),
                           # mean over seasons of the per-run means (each run has equal weight)
                           "mean_of_run_means": {k: _mean([r["metrics"][k]["mean"] for r in group]) for k in SE_KEYS}})
    write("se_error", {"definition": {"noise_level": "sigma_PQ = L (relative), sigma_V = L / 2 (relative)",
                                      "dropout": "probability that a meter reading is missing in a tick",
                                      "error": "RMSE of |V| (pu) and of line loading (percentage points), "
                                               "estimate vs simulated truth, per tick; eval only"},
                       "ticks_per_run": ticks, "minutes_per_tick": 60, "runs": runs, "pooled": pooled})


def _mean(values: list[float | None]) -> float | None:
    values = [v for v in values if v is not None]
    return float(np.mean(values)) if values else None


# --- 2. bad data: detection over injected faults, false alarms on clean runs --------------------

def bad_data(factors: tuple[float, ...]) -> None:
    twin = headless(season="post_monsoon", seed=7)
    noise = twin.config.noise
    twin.step()
    trials = []
    for factor in factors:
        for channel in meters():
            twin.enqueue({"cmd": "inject_bad_measurement", "index": channel.index, "factor": factor})
            frame = twin.step()
            exact = abs(channel_value(twin._truth.net, channel))
            sigma = noise.sigma_v * exact if channel.kind == "v" else max(noise.sigma_pq * exact, MIN_SIGMA_MW)
            sync, label = frame["sync"], twin._model.label(channel.index)
            removed = sync["removed_measurements"] if sync else []
            trials.append({"index": channel.index, "label": label, "kind": _kind(channel), "factor": factor,
                           "error_sigma": abs(factor - 1.0) * exact / sigma if sigma else None,
                           "se_status": frame["se_status"],
                           "flagged": bool(sync and sync["status"] == "drifting"),
                           "confirmed": bool(sync and sync["bad_data_confirmed"]),
                           "removed_faulty": label in removed,
                           "removed_other": [m for m in removed if m != label]})
            twin.enqueue({"cmd": "inject_bad_measurement", "index": channel.index, "factor": 1})
            twin.step()
        print(f"  bad_data factor {factor}: {sum(t['flagged'] for t in trials if t['factor'] == factor)} flagged")

    def summary(group: list[dict[str, Any]]) -> dict[str, Any]:
        flagged = [t for t in group if t["flagged"]]
        return {"detected": rate(len(flagged), len(group)),
                "faulty_meter_removed_when_detected": rate(sum(t["removed_faulty"] for t in flagged), len(flagged)),
                "a_good_meter_also_removed": rate(sum(bool(t["removed_other"]) for t in flagged), len(flagged)),
                "estimator_not_ok": sum(t["se_status"] != "ok" for t in group)}

    write("bad_data", {
        "setup": {"season": "post_monsoon", "seed": 7, "chi2_prob_false": twin.config.chi2_prob_false,
                  "faults": "every meter once per factor, one at a time, each followed by a clean tick",
                  "factors": list(factors)},
        "overall": summary(trials),
        # sigma is relative to the reading, so a factor f is |f - 1| / sigma_rel standard deviations
        # except on small P/Q readings, where the absolute floor makes the fault smaller in sigma.
        "by_factor": {str(f): {**summary([t for t in trials if t["factor"] == f]),
                               "error_sigma": stats([t["error_sigma"] for t in trials if t["factor"] == f])}
                      for f in factors},
        "by_kind": {k: summary([t for t in trials if t["kind"] == k]) for k in sorted({t["kind"] for t in trials})},
        "trials": trials})


def _kind(channel: Any) -> str:
    if channel.kind == "v":
        return "voltage"
    return f"{channel.kind.upper()} {'flow' if channel.element_type == 'line' else 'injection'}"


def false_alarms(ticks: int) -> None:
    results = {}
    for alpha in (0.01, 0.05):
        twin = headless(season="post_monsoon", seed=11, chi2_prob_false=alpha)
        frames = [twin.step() for _ in range(ticks)]
        synced = [f["sync"] for f in frames if f["sync"]]
        results[str(alpha)] = {"ticks": ticks, "ticks_with_estimate": len(synced),
                               "flagged": rate(sum(s["status"] == "drifting" for s in synced), len(synced)),
                               "confirmed_by_pandapower": rate(sum(s["bad_data_confirmed"] for s in synced), len(synced)),
                               "chi2": stats([s["chi2"] for s in synced]),
                               "threshold": synced[0]["chi2_threshold"] if synced else None}
        print(f"  false_alarms alpha={alpha}: {results[str(alpha)]['flagged']}")
    write("false_alarms", {"setup": {"season": "post_monsoon", "seed": 11, "faults": "none",
                                     "minutes_per_tick": 5}, "by_alpha": results})


# --- 3. look-ahead lead time ---------------------------------------------------------------------

DAYS = {   # summer; extra demand (unknown to the forecast) ramps from 08:00 to 14:00; circuit A of section 0 trips
    "overload_1": {"peak": 1.95, "trip": 9 * 60, "seed": 21},
    "overload_2": {"peak": 2.05, "trip": 10 * 60, "seed": 22},
    "overload_3": {"peak": 2.15, "trip": 11 * 60, "seed": 23},
    "control_ramp": {"peak": 1.6, "trip": 10 * 60, "seed": 24},
    "control_flat": {"peak": 1.0, "trip": 10 * 60, "seed": 25},
}


def lookahead(names: list[str], end_minute: int) -> None:
    days = {}
    for name in names:
        day = DAYS[name]
        twin = CorridorTwin(TwinConfig(season="summer", seed=day["seed"], start_minute=6 * 60,
                                       demand_script=((0, 1.0), (8 * 60, 1.0), (14 * 60, day["peak"]), (24 * 60, day["peak"]))))
        ticks, first = [], {}
        while twin.minute < end_minute:
            if (twin.minute + twin.config.minutes_per_tick) % (24 * 60) == day["trip"]:
                twin.enqueue({"cmd": "trip_line", "line": 0})
            f = twin.step()
            loading = [v for v in f["line_loading_pct"] if v is not None]
            ahead = f["lookahead"]
            fresh = ahead["computed_tick"] == f["tick"] and ahead["status"] == "ok"
            row = {"time": f["sim_time"], "minute": twin.minute, "pf": f["pf_status"],
                   "max_loading_true": max(loading) if loading else None}
            if fresh:
                outcomes = [c["outcome"] for c in ahead["top_contingencies"]]
                row.update(risk=ahead["risk"], forecast_max_loading=ahead["forecast_max_loading_pct"],
                           forecast_collapse=ahead["forecast_collapse"], outcomes=outcomes)
                flags = {"insecure": ahead["risk"] == "insecure",
                         "forecast_overload": ahead["forecast_collapse"] or (ahead["forecast_max_loading_pct"] or 0) >= 100,
                         "cascade_outcome": any(o in ("overload_cascade", "voltage_collapse") for o in outcomes)}
                for flag, raised in flags.items():
                    if raised:
                        first.setdefault(flag, twin.minute)
            if f["pf_status"] == "collapsed":
                first.setdefault("truth_collapse", twin.minute)
            elif loading and max(loading) >= 100:
                first.setdefault("truth_overload", twin.minute)
            ticks.append(row)
        event = first.get("truth_overload", first.get("truth_collapse"))
        days[name] = {**day, "first_minute": first,
                      "lead_min": {flag: (event - first[flag]) if event is not None and flag in first else None
                                   for flag in ("insecure", "forecast_overload", "cascade_outcome")},
                      "ticks": ticks}
        print(f"  lookahead {name}: first {first}")
    previous = OUT / "lookahead.json"
    if previous.exists():                           # runs of a subset of days add to the earlier ones
        kept = json.loads(previous.read_text(encoding="utf-8"))["days"]
        days = {**{k: v for k, v in kept.items() if k in DAYS}, **days}
    write("lookahead", {"setup": {"season": "summer", "minutes_per_tick": 5, "lookahead_every_ticks": 6,
                                  "horizon_min": 30, "end_minute": end_minute, "line_tripped": 0,
                                  "demand": "profile x scripted factor (1 until 08:00, linear to 'peak' at 14:00); "
                                            "the forecast only knows the profile",
                                  "lead_min": "first truth overload (or collapse) minus first flag, minutes; "
                                              "None = flag never raised or no truth event"},
                        "days": days})


# --- 4. tick latency -----------------------------------------------------------------------------

def latency(ticks: int) -> None:
    twin = CorridorTwin(TwinConfig())               # the configuration the server runs
    frames = [twin.step() for _ in range(ticks)]
    stages = ("pf", "se", "chi2", "predict", "total")
    with_predict = [f for f in frames if f["lookahead"]["computed_tick"] == f["tick"]]
    write("latency", {"setup": {"season": "post_monsoon", "ticks": ticks, "lookahead_every": 6,
                                "note": "wall-clock ms on this machine; single process; includes the first tick"},
                      "all_ticks": {s: stats([f["timings_ms"][s] for f in frames]) for s in stages},
                      "lookahead_ticks": {s: stats([f["timings_ms"][s] for f in with_predict]) for s in ("predict", "total")},
                      "other_ticks": {"total": stats([f["timings_ms"]["total"] for f in frames if f not in with_predict])}})


# --- 5. exploratory: hidden load at a tap ----------------------------------------------------------

def theft(taps: tuple[str, ...], sizes: tuple[float, ...], ticks: int) -> None:
    """EXPLORATORY. Rank taps by the largest normalised residual of their zero-injection rows."""
    twin = headless(season="post_monsoon", seed=31)
    twin.step()
    bus_of = {str(n): int(i) for i, n in twin._truth.net.bus.name.items()}
    tap_rows = twin._model.virtual_rows.element.astype(int)

    def ranking() -> list[int]:
        check = check_sync(twin._model, twin.config.chi2_prob_false)
        worst: dict[int, float] = {}
        for index, value in zip(check.index, check.normalised):
            if index >= VIRTUAL_INDEX:
                bus = int(tap_rows[index])
                worst[bus] = max(worst.get(bus, 0.0), float(value))
        return sorted(worst, key=worst.get, reverse=True)

    cases = []
    for tap in taps:
        bus = bus_of[tap]
        for size in (0.0, *sizes):
            twin._truth.hidden_mw = {bus: size} if size else {}
            ranks = []
            for _ in range(ticks):
                frame = twin.step()
                order = ranking() if frame["se_status"] == "ok" else []
                ranks.append(order.index(bus) + 1 if bus in order else None)
            cases.append({"tap": tap, "hidden_mw": size, "ranks": ranks,
                          "top3": rate(sum(r is not None and r <= 3 for r in ranks), len(ranks))})
            print(f"  theft {tap} {size} MW: ranks {ranks}")
        twin._truth.hidden_mw = {}
    write("theft_exploratory", {"label": "EXPLORATORY",
                                "setup": {"season": "post_monsoon", "seed": 31, "ticks_per_case": ticks,
                                          "n_taps_ranked": int(tap_rows.nunique()), "power_factor": 0.95,
                                          "rank": "1 = tap with the largest normalised residual on its zero-injection rows",
                                          "hidden_mw_0": "same tap without hidden load: the chance-level reference"},
                                "cases": cases})


# --- markdown tables for docs/twin.md, read back from the JSON files ------------------------------

def report() -> None:
    def load(name: str) -> dict[str, Any] | None:
        path = OUT / f"{name}.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None

    def pct(r: dict[str, Any]) -> str:
        return f"{r['hits']}/{r['total']} ({100 * r['rate']:.1f} %)" if r["total"] else "0/0"

    def src(d: dict[str, Any]) -> str:
        return f"_Source: `{d['experiment']}.json`, commit {d['git_commit']}{' + local changes' if d['twin_code_modified'] else ''}._\n"

    if (d := load("se_error")):
        print("| Noise level | Dropout | Estimates ok | V RMSE all (pu) | V RMSE unmetered (pu) | Loading RMSE all (pp) | Loading RMSE unmetered (pp) |")
        print("|---|---|---|---|---|---|---|")
        for r in d["pooled"]:
            m = r["mean_of_run_means"]
            print(f"| {100 * r['noise_level']:.0f} % | {100 * r['dropout']:.0f} % | {r['ok_ticks']}/{r['ticks']} | {m['vm_rmse_pu_all']:.5f} | "
                  f"{m['vm_rmse_pu_unmetered']:.5f} | {m['loading_rmse_pct_all']:.3f} | {m['loading_rmse_pct_unmetered']:.3f} |")
        print(src(d))
    if (d := load("bad_data")):
        print("| Faults | Detected (chi-square) | Faulty meter removed, of detected | A good meter also removed, of detected |")
        print("|---|---|---|---|")
        rows = [("all", d["overall"])] + [(f"factor x{k}", v) for k, v in d["by_factor"].items()] + [(k, v) for k, v in d["by_kind"].items()]
        for name, v in rows:
            print(f"| {name} | {pct(v['detected'])} | {pct(v['faulty_meter_removed_when_detected'])} | {pct(v['a_good_meter_also_removed'])} |")
        print(src(d))
    if (d := load("false_alarms")):
        print("| Test level (alpha) | Threshold | Clean ticks flagged | Confirmed by pandapower | Mean chi-square |")
        print("|---|---|---|---|---|")
        for a, v in d["by_alpha"].items():
            print(f"| {a} | {v['threshold']:.1f} | {pct(v['flagged'])} | {pct(v['confirmed_by_pandapower'])} | {v['chi2']['mean']:.1f} |")
        print(src(d))
    if (d := load("lookahead")):
        def hhmm(m: int | None) -> str:
            return "-" if m is None else f"{m // 60:02d}:{m % 60:02d}"
        print("| Day | Peak factor | Trip | First insecure flag | First forecast overload | First cascade outcome | Truth overload | Truth collapse | Lead (insecure / forecast / cascade), min |")
        print("|---|---|---|---|---|---|---|---|---|")
        for name, day in d["days"].items():
            f, lead = day["first_minute"], day["lead_min"]
            leads = " / ".join("-" if lead[k] is None else str(lead[k]) for k in ("insecure", "forecast_overload", "cascade_outcome"))
            print(f"| {name} | {day['peak']} | {hhmm(day['trip'])} | {hhmm(f.get('insecure'))} | {hhmm(f.get('forecast_overload'))} | "
                  f"{hhmm(f.get('cascade_outcome'))} | {hhmm(f.get('truth_overload'))} | {hhmm(f.get('truth_collapse'))} | {leads} |")
        print(src(d))
    if (d := load("latency")):
        print("| Stage | p50 (ms) | p95 (ms) | max (ms) |")
        print("|---|---|---|---|")
        for k, v in d["all_ticks"].items():
            print(f"| {k} (all {v['n']} ticks) | {v['p50']:.0f} | {v['p95']:.0f} | {v['max']:.0f} |")
        for k, v in d["lookahead_ticks"].items():
            print(f"| {k} (the {v['n']} look-ahead ticks) | {v['p50']:.0f} | {v['p95']:.0f} | {v['max']:.0f} |")
        v = d["other_ticks"]["total"]
        print(f"| total (the {v['n']} other ticks) | {v['p50']:.0f} | {v['p95']:.0f} | {v['max']:.0f} |")
        print(f"_Machine: {d['machine']}, Python {d['python']}._ " + src(d))
    if (d := load("theft_exploratory")):
        print(f"| Tap | Hidden load (MW) | Rank per tick (of {d['setup']['n_taps_ranked']} taps) | In top 3 |")
        print("|---|---|---|---|")
        for c in d["cases"]:
            print(f"| {c['tap']} | {c['hidden_mw']:g} | {', '.join(str(r) for r in c['ranks'])} | {pct(c['top3'])} |")
        print(src(d))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", nargs="*", default=["se_error", "bad_data", "false_alarms", "lookahead", "latency", "theft"])
    parser.add_argument("--days", nargs="*", default=list(DAYS))
    parser.add_argument("--report", action="store_true", help="print markdown tables from the JSON files")
    args = parser.parse_args()
    if args.report:
        report()
        return
    started = time.perf_counter()
    for name in args.only:
        t0 = time.perf_counter()
        print(f"[{name}]")
        {"se_error": lambda: se_error(ticks=24),
         "bad_data": lambda: bad_data(factors=(0.9, 1.2)),
         "false_alarms": lambda: false_alarms(ticks=144),
         "lookahead": lambda: lookahead(args.days, end_minute=16 * 60),
         "latency": lambda: latency(ticks=120),
         "theft": lambda: theft(("TAP_50", "TAP_150", "TAP_250", "TAP_340"), (2.0, 5.0, 10.0), ticks=3)}[name]()
        print(f"[{name}] {time.perf_counter() - t0:.0f} s")
    print(f"done in {time.perf_counter() - started:.0f} s")


if __name__ == "__main__":
    main()
