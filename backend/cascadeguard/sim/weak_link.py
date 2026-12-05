# OWNER: P1 | STATUS: ACTIVE
"""Weak-link ranking module identifying critical corridor transmission branches.

Implements P1-7:
  - Ranks corridor line elements by seasonal vulnerability and load loss
  - Produces seasonal weak-link reports
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
import pandas as pd
import pandapower as pp

from cascadeguard.grid.corridor_model import build_corridor_network
from cascadeguard.grid.seasons import apply_season, load_season_profiles
from cascadeguard.sim.cascade_engine import simulate_cascade


def generate_seasonal_weak_link_report(
    seasons: list[str] | None = None,
    k: int = 1,
    load_scale: float = 1.0,
) -> pd.DataFrame:
    """Evaluate N-k line trips across seasons and rank lines by severity."""
    all_seasons = load_season_profiles()
    if seasons is None:
        seasons = ["monsoon", "post_monsoon", "summer"]

    rows = []
    base_net = build_corridor_network(load_scale=load_scale)
    num_lines = len(base_net.line)

    for season_name in seasons:
        if season_name not in all_seasons:
            continue
        season_profile = all_seasons[season_name]
        net = build_corridor_network(load_scale=load_scale)
        apply_season(net, season_profile)

        for line_idx in range(num_lines):
            res = simulate_cascade(net, initial_trips=[line_idx])
            rows.append({
                "scenario_id": f"{season_name}-ls{load_scale:.4f}-k{k}-{line_idx}",
                "season": season_name,
                "load_scale": load_scale,
                "line_index": line_idx,
                "line_name": str(net.line.at[line_idx, "name"]),
                "from_bus": int(net.line.at[line_idx, "from_bus"]),
                "to_bus": int(net.line.at[line_idx, "to_bus"]),
                "total_lines_tripped": int(res.total_lines_tripped),
                "cascade_depth": int(res.cascade_depth),
                "load_lost_mw": round(max(0.0, float(res.load_lost_mw)), 2),
                "bengaluru_load_lost_mw": round(max(0.0, float(res.bengaluru_load_lost_mw)), 2),
                "blackout": bool(res.blackout),
                "converged": bool(res.converged),
            })

    df = pd.DataFrame(rows)
    df.sort_values(by=["load_lost_mw", "total_lines_tripped", "cascade_depth"], ascending=False, inplace=True)
    return df


def publish_seasonal_weak_link_report(
    load_scale: float = 1.4,
    top_n: int = 10,
    output_path: str | Path = "data/processed/seasonal_weak_link_report.json",
) -> dict[str, Any]:
    """Publish one verified weak-link ranking per seasonal preset with scenario IDs."""
    df = generate_seasonal_weak_link_report(load_scale=load_scale)
    rankings: dict[str, list[dict[str, Any]]] = {}
    for season_name in ("monsoon", "post_monsoon", "summer"):
        sub = df[df["season"] == season_name].sort_values(
            by=["load_lost_mw", "total_lines_tripped", "cascade_depth", "line_index"],
            ascending=[False, False, False, True],
        ).head(top_n)
        entries = []
        for rank, row in enumerate(sub.to_dict(orient="records"), start=1):
            row["rank"] = rank
            entries.append(row)
        rankings[season_name] = entries

    report = {
        "report_version": "1.0.0",
        "topology_version": "corridor_v0.1.0",
        "season_preset_version": "1.0.0",
        "load_scale": load_scale,
        "top_n_per_season": top_n,
        "rankings_by_season": rankings,
    }
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report
