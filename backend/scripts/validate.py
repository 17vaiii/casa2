"""Run from backend: python -B -m scripts.validate --jobs 3 --publish"""
import argparse
import csv
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path

from scripts.validation_models import ROOT, DATA, cascade_metrics, digest, theft_metrics

PUBLIC = ROOT.parent / "public/data"
MODELS = ROOT / "data/models"
SEASONS = ("monsoon", "post_monsoon", "summer")


def output_hash(path):
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def inputs():
    files = [MODELS / "cascade_gnn.pt", MODELS / "theft/theft_bundle.joblib",
             MODELS / "mitigation/cascade_case_library.pkl", DATA / "multi_topology_scenarios.parquet",
             *(DATA / "theft" / f"{n}.parquet" for n in ("consumer_scores", "consumer_features", "ntl_ratio_by_substation")),
             *(ROOT / "configs").rglob("*.yaml"), *(ROOT / "cascadeguard").rglob("*.py"),
             *(ROOT / "scripts").glob("valid*.py")]
    def fingerprint(p):
        if p.suffix in (".py", ".yaml"):
            return hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        return digest(p)
    return {p.relative_to(ROOT).as_posix(): fingerprint(p) for p in sorted(files)}


def write_json(path, data):
    path.write_text(json.dumps(data, allow_nan=False, ensure_ascii=False, separators=(",", ":")) + "\n",
                    encoding="utf-8")


def table(folder, name, rows):
    write_json(folder / (name + ".json"), rows)
    with (folder / (name + ".csv")).open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=rows[0].keys())
        writer.writeheader()
        for row in rows:
            writer.writerow({k: json.dumps(v, sort_keys=True) if isinstance(v, (list, dict)) else v
                             for k, v in row.items()})


def summary(rows, paired):
    import pandas as pd
    df = pd.DataFrame(rows)
    if df.duplicated(["season", "event"]).any() or len(paired) != 9:
        raise ValueError("Duplicate events or missing paired controls")
    result = []
    for season in SEASONS:
        group = df[df.season == season]
        need = group[group.needs_mitigation]
        record = dict(season=season, events=len(group), needing_mitigation=len(need))
        for method in ("before", "greedy", "cold", "opt"):
            record[method + "_mean_lost_pct"] = float(need[method + "_lost_pct"].mean()) if len(need) else None
            record[method + "_pass_rate"] = float(need[method + "_verified"].mean()) if len(need) else None
        result.append(record)
    link = {"events": len(paired), "intensity": 3,
            "events_needing_mitigation_on_truth": sum(not p["no_action_verified_on_truth"] for p in paired)}
    for method in ("scada", "aware"):
        link[method + "_plans_verified_on_truth"] = sum(bool(p[method + "_verified_on_truth"]) for p in paired)
    return dict(mitigation=result, theft_aware_mitigation=link)


def physics():
    from cascadeguard.mitigation.service import _state
    from cascadeguard.theft.hidden_load import snapshot_from_net
    from cascadeguard.grid.loaders import load_grid, run_power_flow
    results, graphs = {}, {}
    for name in ("ieee14", "ieee30", "ieee57", "ieee118", *SEASONS):
        if name in SEASONS:
            graphs[name] = {}
            for level in (0, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5):
                state = _state(name, bool(level), float(level))
                graph = snapshot_from_net(state.net, [])
                graph.update(season=name, intensity=level, operating_model="mitigation", grid_id="corridor_v0",
                             demand_mw=state.total_load_mw, hydro_mw=state.hydro.base_mw, tie_mw=state.tie_mw)
                graphs[name][str(level)] = graph
            net = _state(name, False, 3.0).net
        else:
            net = load_grid(name)
            if not run_power_flow(net, numba=False):
                raise ValueError(f"{name} did not converge")
        losses = sum(net[key].pl_mw.sum() for key in ("res_line", "res_trafo", "res_trafo3w", "res_impedance"))
        residual = abs(float(net.res_bus.p_mw.sum() + losses))
        if not net.converged or net.res_bus.vm_pu.isna().any() or not residual < 1e-3:
            raise ValueError(f"{name}: invalid AC solution or imbalance {residual} MW")
        results[name] = dict(buses=len(net.bus), lines=len(net.line), balance_error_mw=residual)
    return results, graphs


def parity(rows):
    """Replay through the actual HTTP contract with an isolated audit database."""
    from unittest.mock import patch
    from fastapi.testclient import TestClient
    from cascadeguard.api import audit
    from cascadeguard.api.main import app

    checked = 0
    with tempfile.TemporaryDirectory() as tmp, patch.object(audit, "DEFAULT_DB", Path(tmp) / "audit.db"), TestClient(app) as client:
        for row in rows:
            if row["lines"] not in ([0], [0, 1], []):
                continue
            snapshot = {k: row[k] for k in ("season", "lines", "tie_loss")}
            response = client.post("/api/mitigate", json={"snapshot": snapshot})
            response.raise_for_status()
            data = response.json()
            for key, field in (("before", "before"), ("opt", "recommendation")):
                if not math.isclose(row[key + "_lost_mw"], data[field]["total_lost_mw"], abs_tol=.001) or (
                        row[key + "_verified"] != data[field]["verified"]):
                    raise ValueError(f"API mismatch for {snapshot} {key}")
            if row["before_cascade"] != data["before"]["cascade"]:
                raise ValueError(f"Cascade mismatch for {snapshot}")
            checked += 1
    if checked != 9:
        raise ValueError("Expected nine API controls")
    return checked


def run(folder, jobs, quick):
    from scripts.validation_cases import sweep
    from cascadeguard.mitigation import load_config
    hashes = inputs()
    checks, graphs = physics()
    cases = sweep(jobs, quick)
    rows = [r for r, _ in cases]
    paired = [p for _, p in cases if p]
    report = summary(rows, paired)
    report.update(physics=checks, api_controls=parity(rows), cascade=cascade_metrics(), theft=theft_metrics(),
                  generated_utc=datetime.now(timezone.utc).isoformat(), seed=load_config().get("seed", 42),
                  versions={n: version(n) for n in ("pandapower", "torch", "scikit-learn", "ortools")},
                  quick=quick, cases=len(rows), model="corridor_v0 per-circuit ratings, live retrieval enabled")
    if hashes != inputs():
        raise ValueError("Validation inputs changed during run")
    table(folder, "mitigation_results", rows)
    table(folder, "theft_aware_mitigation", paired)
    table(folder, "seasonal_comparison", report["mitigation"])
    table(folder, "inspection_comparison", [dict(model=k, **v) for k, v in report["theft"].items()])
    table(folder, "cascade_evaluation", [report["cascade"]])
    write_json(folder / "grid_snapshots.json", graphs)
    write_json(folder / "mitigation_metrics.json", report)
    from scripts.validation_report import render
    render(folder, report)
    write_json(folder / "validation_manifest.json", dict(inputs=hashes, outputs={
        p.name: output_hash(p) for p in sorted(folder.iterdir())}))


def publish(folder):
    import pandas as pd
    # Write through temporary siblings. The manifest is the final commit marker.
    for name in ("mitigation_results", "theft_aware_mitigation"):
        path = DATA / "mitigation" / (name + ".parquet")
        df = pd.DataFrame(json.loads((folder / (name + ".json")).read_text()))
        if "actions" in df:
            df["actions"] = df.actions.map(json.dumps)
        df.to_parquet(path.with_suffix(".pending"), index=False)
        path.with_suffix(".pending").replace(path)
    files = [(folder / "mitigation_metrics.json", MODELS / "mitigation/mitigation_metrics.json")]
    files += [(p, PUBLIC / p.name) for p in sorted(folder.iterdir(), key=lambda p: p.name == "validation_manifest.json")]
    for source, dest in files:
        pending = dest.with_suffix(dest.suffix + ".pending")
        shutil.copyfile(source, pending)
        pending.replace(dest)


def check():
    manifest = json.loads((PUBLIC / "validation_manifest.json").read_text())
    current = inputs()
    changed = [k for k in current.keys() | manifest["inputs"].keys() if current.get(k) != manifest["inputs"].get(k)]
    changed += [k for k, v in manifest["outputs"].items() if not (PUBLIC / k).exists() or output_hash(PUBLIC / k) != v]
    if changed:
        raise SystemExit("Stale benchmark. Revalidate before publishing: " + ", ".join(sorted(changed)))
    print("Validation inputs and published outputs match the manifest.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=2)
    parser.add_argument("--quick", action="store_true")
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        return check()
    if args.quick and args.publish:
        parser.error("Quick runs cannot replace the full benchmark")
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    subprocess.run([sys.executable, "-B", "-m", "pytest", "-q", "tests", "-p", "no:cacheprovider"],
                   cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        folder = Path(tmp)
        run(folder, args.jobs, args.quick)
        if args.publish:
            publish(folder)
            check()
        else:
            dest = ROOT / "build" / ("validation-quick" if args.quick else "validation")
            shutil.copytree(folder, dest, dirs_exist_ok=True)
            print(dest / "validation.html")


if __name__ == "__main__":
    main()
