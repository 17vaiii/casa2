# OWNER: P3 | STATUS: ACTIVE
"""Explainability and critical-line attribution for cascade predictions.

Implements P3-6:
  - Line attribution scores for why a cascade propagated
  - Identification of critical bottleneck transmission paths
"""

from __future__ import annotations

from collections import deque
from typing import Any
import numpy as np
import torch
from torch_geometric.data import Data
from torch_geometric.explain import Explainer, GNNExplainer

from cascadeguard.cascade_ml.gnn import CascadeGNN


class CascadeRisk(torch.nn.Module):
    """Expose the screening risk as a graph-level regression target."""

    def __init__(self, model: CascadeGNN):
        super().__init__()
        self.model = model

    def forward(self, x, edge_index, edge_attr, physical_line_index, line_features):
        out = self.model(x, edge_index, edge_attr, *physical_line_index, line_features)
        return (2 * out["load_loss_mw"] + 5 * out["cascade_size"]
                + 10 * out["has_cascade_prob"]).flatten()


def trace_propagation(data: Data, probabilities: np.ndarray, initial_trips: set[int],
                      limit: int) -> list[dict[str, Any]]:
    """Order predicted failures by graph distance from the initial outage, then probability."""
    endpoints = data.physical_line_index.T.tolist()
    line_ids = data.line_ids.tolist()
    neighbors: list[list[int]] = [[] for _ in range(data.num_nodes)]
    for a, b in endpoints:
        neighbors[a].append(b)
        neighbors[b].append(a)
    distance = {bus: 0 for line in initial_trips for bus in endpoints[line]}
    queue = deque(sorted(distance))
    while queue:
        bus = queue.popleft()
        for other in neighbors[bus]:
            if other not in distance:
                distance[other] = distance[bus] + 1
                queue.append(other)
    result = []
    for line, (a, b) in enumerate(endpoints):
        if line in initial_trips or probabilities[line] < 0.5:
            continue
        hops = [distance[bus] for bus in (a, b) if bus in distance]
        result.append({"line_index": line_ids[line], "hop": min(hops) + 1 if hops else None,
                       "failure_probability": round(float(probabilities[line]), 4)})
    result.sort(key=lambda row: (row["hop"] is None, row["hop"] or 0,
                                 -row["failure_probability"], row["line_index"]))
    return result[:limit]


class CascadeExplainer:
    """Fit PyG masks around a single scenario's predicted risk."""

    def __init__(self, model: CascadeGNN, epochs: int = 40):
        self.model = model
        self.explainer = Explainer(
            model=CascadeRisk(model), algorithm=GNNExplainer(epochs=epochs),
            explanation_type="model", node_mask_type="object", edge_mask_type="object",
            model_config={"mode": "regression", "task_level": "graph", "return_type": "raw"},
        )

    def explain_scenario(self, data: Data, top_k_lines: int = 5) -> dict[str, Any]:
        """Explain the critical transmission elements driving the predicted cascade."""
        self.model.eval()

        with torch.no_grad():
            out = self.model.predict_graph(data)
        with torch.enable_grad(), torch.random.fork_rng():
            torch.manual_seed(42)
            masks = self.explainer(data.x, data.edge_index, edge_attr=data.edge_attr,
                                   physical_line_index=data.physical_line_index,
                                   line_features=data.line_features)
        edge_mask = masks.edge_mask.detach().reshape(2, data.num_lines).mean(0).cpu().numpy()
        bus_mask = masks.node_mask.detach().flatten().cpu().numpy()
        probs = out["line_probs"].cpu().numpy()
        initial_trips = set(np.where(data.line_features[:, 3].cpu().numpy() > 0.5)[0])
        line_ids = data.line_ids.tolist()

        critical_lines = []
        for line_idx, (grad, prob) in enumerate(zip(edge_mask, probs)):
            if line_idx in initial_trips:
                continue  # Skip initial trigger lines
            # Average the masks for the two directed edges of the physical line.
            attribution_score = float(grad)
            critical_lines.append({
                "line_index": line_ids[line_idx],
                "attribution_score": round(attribution_score, 4),
                "failure_probability": round(float(prob), 4),
                "mask_weight": round(float(grad), 6),
            })

        critical_lines.sort(key=lambda x: (x["failure_probability"], x["attribution_score"]), reverse=True)

        critical_buses = [
            {"bus_index": int(bi), "attribution_score": round(float(bg), 4), "mask_weight": round(float(bg), 6)}
            for bi, bg in enumerate(bus_mask)
        ]
        critical_buses.sort(key=lambda x: x["attribution_score"], reverse=True)

        return {
            "method": "GNNExplainer",
            "predicted_propagation_path": trace_propagation(data, probs, initial_trips, top_k_lines),
            "initial_trips": sorted(line_ids[i] for i in initial_trips),
            "predicted_cascade_size": round(float(out["cascade_size"].item()), 2),
            "predicted_load_loss_mw": round(float(out["load_loss_mw"].item()), 2),
            "critical_propagation_lines": critical_lines[:top_k_lines],
            "critical_buses": critical_buses[:top_k_lines],
        }


def validate_explanation_against_simulator(
    explanation: dict[str, Any],
    sim_result: Any,
    scenario_id: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compare GNN highlighted lines/buses with simulator evidence and return separate outputs."""
    highlighted_lines = [int(x["line_index"]) for x in explanation.get("critical_propagation_lines", [])]
    highlighted_buses = [int(x["bus_index"]) for x in explanation.get("critical_buses", [])]

    sim_failed_lines = [int(x) for x in getattr(sim_result, "failed_lines", [])]
    sim_initial = set(int(x) for x in getattr(sim_result, "initial_trips", []))
    sim_propagated_lines = [li for li in sim_failed_lines if li not in sim_initial]
    sim_affected_buses = [int(x) for x in getattr(sim_result, "affected_buses", [])]

    line_overlap = sorted(set(highlighted_lines).intersection(sim_propagated_lines))
    bus_overlap = sorted(set(highlighted_buses).intersection(sim_affected_buses))

    explanation_output = {
        "scenario_id": scenario_id,
        "explanation": explanation,
        "simulator_comparison": {
            "highlighted_lines": highlighted_lines,
            "simulator_failed_lines": sim_failed_lines,
            "simulator_propagated_lines": sim_propagated_lines,
            "line_overlap": line_overlap,
            "line_hit_rate": round(len(line_overlap) / max(len(highlighted_lines), 1), 4),
            "propagated_line_recall": round(len(line_overlap) / max(len(sim_propagated_lines), 1), 4),
            "highlighted_buses": highlighted_buses,
            "simulator_affected_buses": sim_affected_buses,
            "bus_overlap": bus_overlap,
            "bus_hit_rate": round(len(bus_overlap) / max(len(highlighted_buses), 1), 4),
        },
    }

    relay_trip_output = {
        "scenario_id": scenario_id,
        "converged": bool(getattr(sim_result, "converged", True)),
        "cascade_depth": int(getattr(sim_result, "cascade_depth", 0)),
        "total_lines_tripped": int(getattr(sim_result, "total_lines_tripped", 0)),
        "load_lost_mw": round(float(getattr(sim_result, "load_lost_mw", 0.0)), 2),
        "blackout": bool(getattr(sim_result, "blackout", False)),
        "initial_trips": sorted(sim_initial),
        "failed_lines": sim_failed_lines,
        "affected_buses": sim_affected_buses,
        "relay_trip_sequence": getattr(sim_result, "line_trip_sequence", []),
    }
    return explanation_output, relay_trip_output
