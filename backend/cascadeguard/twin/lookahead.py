"""Look-ahead: forecast the estimated state, rank N-1 outages with the GNN, verify the top few.

The forecast scales every estimated load by the change of the daily profile over the horizon. It
does not know about demand that departs from the profile. The GNN only ranks; what is reported as
an outcome comes from the AC cascade simulator.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

import pandapower as pp

from cascadeguard.sim.cascade_engine import simulate_cascade
from cascadeguard.twin.adapters import net_to_snapshot
from cascadeguard.twin.estimator import refresh_load_metadata

OVERLOAD_PCT = 100.0


@dataclass(frozen=True)
class Forecast:
    load_ratio: float                   # profile(t + horizon) / profile(t)
    tie_mw: float


@lru_cache(maxsize=2)
def load_screener(checkpoint: Path) -> Any | None:
    """The GNN screener, or ``None`` without a checkpoint. The first call imports torch (slow)."""
    if not checkpoint.exists():
        return None
    import torch

    from cascadeguard.cascade_ml.gnn import CascadeGNN
    from cascadeguard.cascade_ml.screening import ContingencyScreener
    saved = torch.load(checkpoint, map_location="cpu", weights_only=True)
    model = CascadeGNN(**(saved.get("model_config") or {}))
    model.load_state_dict(saved["model_state"])
    return ContingencyScreener(model)


def default_checkpoint() -> Path:
    """The GNN trained on corridor snapshots if present, otherwise the general one (P4's rule)."""
    from cascadeguard.theft.hidden_load import default_checkpoint as corridor_checkpoint
    return corridor_checkpoint()


def look_ahead(net: pp.pandapowerNet, forecast: Forecast, checkpoint: Path, top_k: int = 3) -> dict[str, Any]:
    """Assess ``net`` (a solved copy of the estimated state; it is modified here)."""
    screener = load_screener(checkpoint)
    if screener is None:
        return {"status": "model_unavailable"}
    net.load[["p_mw", "q_mvar"]] *= forecast.load_ratio
    net.sgen.at[net["tie_sgen_idx"], "p_mw"] = forecast.tie_mw
    refresh_load_metadata(net)
    try:
        pp.runpp(net, algorithm="nr", init="dc", max_iteration=30, numba=False)
    except pp.LoadflowNotConverged:
        return {"status": "ok", "risk": "insecure", "forecast_collapse": True}
    max_loading = float(net.res_line.loading_percent[net.line.in_service].max())
    snapshot = net_to_snapshot(net)
    carrying = net.line.index[net.line.in_service & (net.res_line.loading_percent > 0)]
    candidates = [[*snapshot["initial_trips"], int(line)] for line in carrying]
    ranked = screener.screen_contingencies(snapshot, candidates, top_k=len(candidates))["top_contingencies"]
    probability: list[float | None] = [None] * len(net.line)
    for item in ranked:
        probability[item["trips"][-1]] = item["has_cascade_prob"]
    top = [_verify(net, item["trips"][-1], item["has_cascade_prob"]) for item in ranked[:top_k]]
    insecure = max_loading >= OVERLOAD_PCT or any(c["outcome"] != "secure" for c in top)
    return {"status": "ok", "risk": "insecure" if insecure else "secure", "forecast_collapse": False,
            "forecast_max_loading_pct": round(max_loading, 2), "top_contingencies": top,
            "p_cascade_by_line": probability}


def _verify(net: pp.pandapowerNet, line: int, p_cascade: float) -> dict[str, Any]:
    result = simulate_cascade(net, [line])
    total = float(net["total_load_mw"])
    if not result.converged:
        # The engine stops when the power flow fails and reports only load shed so far. P4 and P5
        # count such a collapse as losing everything; do the same.
        outcome, loss = "voltage_collapse", total
    else:
        loss = float(result.load_lost_mw)
        outcome = "overload_cascade" if result.total_lines_tripped > 1 else "islanding" if loss > 0.5 else "secure"
    return {"line": line, "p_cascade": p_cascade, "verified_load_loss_mw": round(loss, 2), "outcome": outcome}
