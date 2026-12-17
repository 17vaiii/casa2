"""Export the paired results and a portable scenario explorer."""
import csv
import json
from collections import Counter
from pathlib import Path


def summarize(rows):
    stats = []
    for key in ("all", "season", "demand", "rating", "intensity", "event", "loading_band"):
        for value in sorted({r[key] for r in rows}):
            group = [r for r in rows if r[key] == value]
            counts = Counter(r["result"] for r in group)
            valid = [r for r in group if r["intact_ok"]]
            stats.append(dict(dimension=key, level=value, total=len(group), valid=len(valid),
                              required=sum(not r["initial_ok"] for r in valid),
                              meter_verified=sum(r["meter_ok"] for r in valid),
                              aware_verified=sum(r["aware_ok"] for r in valid),
                              **{k: counts[k] for k in ("aware_only", "aware_lower", "tie",
                                                       "meter_only", "meter_lower", "neither", "invalid_start")}))
    return stats


def write_csv(path, rows):
    with path.open("w", newline="", encoding="utf8") as stream:
        writer = csv.DictWriter(stream, fieldnames=rows[0].keys(), lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({k: json.dumps(v, sort_keys=True) if isinstance(v, dict) else v for k,v in row.items()})


def report(out, cases):
    rows = []
    for r in cases:
        loading = r["meter_loading"]
        band = ("unavailable" if loading is None else "below 90%" if loading < 90 else
                "90 to <95%" if loading < 95 else "95 to <100%" if loading < 100 else "100% or above")
        rows.append(dict(r, all="all", loading_band=band))
    stats = summarize(rows)
    print(stats[0], flush=True)
    write_csv(out / "summary.csv", stats)
    write_csv(out / "cases.csv", rows)
    differences = [r for r in rows if r["result"].startswith(("aware_", "meter_"))]
    if differences:
        write_csv(out / "differences.csv", differences)
    template = Path(__file__).with_name("stress_template.html").read_text(encoding="utf8")
    data = [{k:v for k,v in row.items() if not k.endswith("_actions")} for row in rows]
    (out / "index.html").write_text(template.replace("__ROWS__", json.dumps(data, allow_nan=False).replace("<", "\\u003c")),
                                     encoding="utf8")


if __name__ == "__main__":
    folder = Path(__file__).resolve().parents[2] / "public/data/stress"
    report(folder, json.loads((folder / "cases.json").read_text()))
