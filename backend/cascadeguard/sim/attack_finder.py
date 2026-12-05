# OWNER: P1 | STATUS: ACTIVE
"""Search offline benchmark contingencies and verify a small shortlist with AC simulation."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import pandapower as pp
import torch

from cascadeguard.cascade_ml.gnn import CascadeGNN
from cascadeguard.cascade_ml.screening import ContingencyScreener
from cascadeguard.data.scenario_generator import grid_snapshot
from cascadeguard.grid.loaders import SUPPORTED_GRIDS, load_grid
from cascadeguard.sim.cascade_engine import simulate_cascade

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CHECKPOINT = ROOT / "data/models/cascade_gnn.pt"
DEFAULT_OUTPUT = ROOT / "data/processed/vulnerability_report.json"


def find_worst_case_attack(
    net: pp.pandapowerNet,
    k_max: int = 2,
    beam_width: int = 5,
    *,
    top_k: int = 5,
    checkpoint_path: Path = DEFAULT_CHECKPOINT,
) -> dict[str, Any]:
    """Rank outages on an offline simulation fixture and verify only the top candidates."""
    if not 1 <= k_max <= 3 or beam_width < 1 or top_k < 1:
        raise ValueError("Expected 1 <= k_max <= 3, beam_width >= 1 and top_k >= 1")
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    model = CascadeGNN(**checkpoint.get("model_config", {}))
    model.load_state_dict(checkpoint.get("model_state", checkpoint))
    screener = ContingencyScreener(model)
    snapshot = grid_snapshot(net)
    lines = [int(i) for i in net.line.index[net.line.in_service]]
    if not lines:
        raise ValueError("The benchmark has no in-service lines")

    def sort_key(row):
        return (-row["fitness"], len(row["trips"]), tuple(row["trips"]))

    candidates = {(line,) for line in lines}
    ranked = []
    screened_count = 0
    for order in range(1, min(k_max, len(lines)) + 1):
        screened = screener.screen_contingencies(snapshot, [list(t) for t in sorted(candidates)],
                                                 top_k=len(candidates))
        rows = screened["top_contingencies"]
        for row in rows:
            row["fitness"] = 2.0 * row["predicted_load_loss_mw"] + 10.0 * row["has_cascade_prob"]
        rows.sort(key=sort_key)
        screened_count += len(rows)
        ranked.extend(rows[:top_k])
        if order < k_max:
            candidates = {
                tuple(sorted([*row["trips"], line]))
                for row in rows[:beam_width] for line in lines if line not in row["trips"]
            }

    verified = []
    for row in sorted(ranked, key=sort_key)[:top_k]:
        result = simulate_cascade(net, initial_trips=row["trips"])
        verified.append({
            "k": len(row["trips"]),
            "worst_trips": row["trips"],
            "worst_trip_names": result.initial_trip_names,
            "total_lines_tripped": result.total_lines_tripped,
            "load_lost_mw": result.load_lost_mw,
            "bengaluru_load_lost_mw": result.bengaluru_load_lost_mw,
            "blackout": result.blackout,
            "converged": result.converged,
            "prediction": row,
        })
    converged = [row for row in verified if row["converged"]]
    best = max(converged, key=lambda row: (row["load_lost_mw"], row["total_lines_tripped"], -row["k"]), default=None)
    return {
        **(best or {}),
        "status": "verified" if best is not None else "no_converged_candidates",
        "screened_count": screened_count,
        "verified_count": len(verified),
        "checkpoint": Path(checkpoint_path).name,
        "settings": {"k_max": k_max, "beam_width": beam_width, "top_k": top_k},
        "verified_shortlist": verified,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--grid", choices=sorted(SUPPORTED_GRIDS), default="ieee14")
    parser.add_argument("--k-max", type=int, default=2)
    parser.add_argument("--beam-width", type=int, default=5)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--checkpoint", type=Path, default=DEFAULT_CHECKPOINT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    torch.set_num_threads(2)
    report = find_worst_case_attack(load_grid(args.grid), args.k_max, args.beam_width,
                                    top_k=args.top_k, checkpoint_path=args.checkpoint)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"grid": args.grid, **report}, indent=2) + "\n", encoding="utf-8")
    print(f"{args.grid}: screened {report['screened_count']}, verified {report['verified_count']} using AC simulation.")
    print(f"Wrote {args.output}")


if __name__ == "__main__":
    main()
