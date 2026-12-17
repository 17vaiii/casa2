# OWNER: P3 | STATUS: ACTIVE
"""Fast N-k contingency screening module using the trained Cascade GNN.

Implements P3-5:
  - Rapid candidate contingency evaluation (<1 ms per contingency)
  - Ranking by predicted severity (load loss and cascade extent)
  - Top-K recall evaluation against exhaustive AC power flow
"""

from __future__ import annotations

import itertools
import time
from typing import Any, Mapping
import numpy as np
import torch
from torch_geometric.data import Batch

from cascadeguard.cascade_ml.gnn import CascadeGNN
from cascadeguard.cascade_ml.graph_builder import build_graph


class ContingencyScreener:
    """High-throughput N-k screening engine."""

    def __init__(self, model: CascadeGNN, device: str = "cpu"):
        self.model = model.to(device)
        self.model.eval()
        self.device = device

    def screen_contingencies(
        self,
        base_snapshot: Mapping[str, Any],
        candidate_trips: list[list[int]],
        top_k: int = 10,
        batch_size: int = 128,
    ) -> dict[str, Any]:
        """Screen a list of candidate line outages and return the top-K highest risk.
        
        Args:
          base_snapshot: Baseline pre-contingency grid snapshot.
          candidate_trips: List of initial line trip sets, e.g. [[0], [1], [0, 5], ...].
          top_k: Number of highest-risk contingencies to return.
          batch_size: Evaluation batch size.
        
        Returns:
          Dictionary with ranked results, elapsed time, and throughput (contingencies/sec).
        """
        t0 = time.perf_counter()
        results = []

        # Process in batches
        for i in range(0, len(candidate_trips), batch_size):
            chunk = candidate_trips[i : i + batch_size]
            graphs = []
            for trips in chunk:
                snap = dict(base_snapshot)
                snap["initial_trips"] = list(trips)
                g = build_graph(snap, include_targets=False)
                graphs.append(g)

            batch = Batch.from_data_list(graphs).to(self.device)
            
            with torch.no_grad():
                out = self.model.predict_graph(batch)

                load_loss_preds = out["load_loss_mw"].cpu().numpy().flatten()
                size_preds = out["cascade_size"].cpu().numpy().flatten()
                prob_preds = out["has_cascade_prob"].cpu().numpy().flatten()

            for j, trips in enumerate(chunk):
                risk_score = float(load_loss_preds[j] * 2.0 + size_preds[j] * 5.0 + prob_preds[j] * 10.0)
                results.append({
                    "trips": trips,
                    "risk_score": round(risk_score, 4),
                    "predicted_load_loss_mw": round(float(load_loss_preds[j]), 2),
                    "predicted_cascade_size": round(float(size_preds[j]), 2),
                    "has_cascade_prob": round(float(prob_preds[j]), 4),
                })

        elapsed = time.perf_counter() - t0
        throughput = len(candidate_trips) / max(elapsed, 1e-6)

        # Sort descending by risk score
        results.sort(key=lambda r: r["risk_score"], reverse=True)
        top_results = results[:top_k]

        return {
            "top_contingencies": top_results,
            "total_screened": len(candidate_trips),
            "elapsed_seconds": round(elapsed, 4),
            "throughput_per_sec": round(throughput, 1),
        }

    def evaluate_top_k_recall(
        self,
        predicted_rankings: list[list[int]],
        true_rankings: list[list[int]],
        k: int = 10,
    ) -> float:
        """Calculate Top-K recall: fraction of true top-K critical contingencies captured."""
        true_top = set(tuple(sorted(x)) for x in true_rankings[:k])
        pred_top = set(tuple(sorted(x)) for x in predicted_rankings[:k])
        if not true_top:
            return 1.0
        overlap = len(true_top.intersection(pred_top))
        return float(overlap / len(true_top))


def rank_baselines(snapshot: Mapping[str, Any], candidates: list[list[int]],
                   seed: int = 42) -> dict[str, list[list[int]]]:
    """Rank the same candidates by endpoint degree, intact loading and chance."""
    endpoints = np.asarray([snapshot["line_from_bus"], snapshot["line_to_bus"]], dtype=int)
    bus_degree = np.bincount(endpoints.ravel())
    line_ids = snapshot.get("line_ids", range(endpoints.shape[1]))
    degree = dict(zip(line_ids, bus_degree[endpoints].sum(axis=0)))
    loading = dict(zip(line_ids, snapshot["pre_line_loading_pct"]))

    def rank(scores):
        return sorted(candidates, key=lambda trips: (-sum(scores[i] for i in trips), tuple(trips)))

    return {
        "degree_baseline": rank(degree),
        "pre_line_loading_baseline": rank(loading),
        "random_baseline": [candidates[i] for i in np.random.default_rng(seed).permutation(len(candidates))],
    }


def generate_bounded_candidates(
    base_snapshot: Mapping[str, Any],
    k: int = 2,
    max_candidates: int = 200,
    seed: int = 42,
) -> list[list[int]]:
    """Generate bounded N-k contingency candidate sets prioritized by pre-contingency loading."""
    if k not in (1, 2, 3):
        raise ValueError("k must be 1, 2, or 3")
    line_from = base_snapshot.get("line_from_bus") or []
    num_lines = len(line_from) if len(line_from) > 0 else 76
    if k == 1:
        return [[i] for i in range(num_lines)]

    loading = base_snapshot.get("pre_line_loading_pct")
    if loading is not None and len(loading) == num_lines:
        ranked_lines = [int(i) for i in np.argsort(-np.asarray(loading, dtype=float))]
    else:
        ranked_lines = list(range(num_lines))

    pool_limit = min(num_lines, 24 if k == 2 else 14)
    pool = ranked_lines[:pool_limit]
    all_combos = [list(c) for c in itertools.combinations(pool, k)]
    if len(all_combos) <= max_candidates:
        return all_combos

    rng = np.random.default_rng(seed)
    head = all_combos[: max_candidates // 2]
    tail_idx = rng.choice(len(all_combos) - len(head), size=max_candidates - len(head), replace=False)
    tail = [all_combos[len(head) + int(i)] for i in sorted(tail_idx)]
    return head + tail


def verify_shortlisted_contingencies(
    base_snapshot: Mapping[str, Any],
    top_contingencies: list[dict[str, Any]],
    grid_id: str = "corridor_v0",
) -> list[dict[str, Any]]:
    """Run shortlisted contingencies through the AC cascade simulator and retain both prediction and outcome."""
    from cascadeguard.grid.corridor_model import build_corridor_network
    from cascadeguard.grid.loaders import load_grid
    from cascadeguard.grid.seasons import apply_season, load_season_profiles
    from cascadeguard.sim.cascade_engine import simulate_cascade

    load_scale = float(base_snapshot.get("load_scale", 1.0))
    season_name = str(base_snapshot.get("season", "post_monsoon"))

    if grid_id == "corridor_v0" and base_snapshot.get("operating_model") == "mitigation":
        from cascadeguard.mitigation.service import _state
        intensity = float(base_snapshot.get("intensity", 0))
        if load_scale != 1 or intensity not in (0, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5):
            raise ValueError("Unsupported operating point for a mitigation snapshot")
        net = _state(season_name, bool(intensity), intensity).net
    elif grid_id == "corridor_v0":
        net = build_corridor_network(load_scale=load_scale)
        profiles = load_season_profiles()
        if season_name in profiles:
            apply_season(net, profiles[season_name])
    else:
        net = load_grid(grid_id)
        if load_scale != 1.0 and len(net.load) > 0:
            net.load["p_mw"] = net.load["p_mw"] * load_scale

    verified: list[dict[str, Any]] = []
    for item in top_contingencies:
        trips = [int(x) for x in item["trips"]]
        sim_res = simulate_cascade(net, initial_trips=trips)
        verified.append({
            "trips": trips,
            "prediction": {
                "risk_score": item["risk_score"],
                "predicted_load_loss_mw": item["predicted_load_loss_mw"],
                "predicted_cascade_size": item["predicted_cascade_size"],
                "has_cascade_prob": item["has_cascade_prob"],
            },
            "verified_outcome": {
                "grid_id": grid_id,
                "season": season_name if grid_id == "corridor_v0" else None,
                "load_scale": load_scale,
                "converged": bool(sim_res.converged),
                "cascade_depth": int(sim_res.cascade_depth),
                "total_lines_tripped": int(sim_res.total_lines_tripped),
                "failed_lines": [int(x) for x in sim_res.failed_lines],
                "load_lost_mw": round(float(sim_res.load_lost_mw), 2),
                "load_shed_pct": round(max(0.0, float(sim_res.load_shed_pct)), 2),
                "blackout": bool(sim_res.blackout),
                "line_trip_sequence": sim_res.line_trip_sequence,
            },
        })
    return verified
