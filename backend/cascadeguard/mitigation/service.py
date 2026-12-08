# OWNER: P5 | NEEDS: P2 | STATUS: ACTIVE
"""Request handler behind ``POST /api/mitigate`` (and reusable by any client)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import pickle
from typing import Any

from cascadeguard.mitigation import ADVISORY
from cascadeguard.mitigation.network import Event, OperatingState, build_state
from cascadeguard.mitigation.verifier import describe_actions, mitigate
from cascadeguard.retrieval.warm_start import warm_mitigate

SEASONS = ("monsoon", "post_monsoon", "summer")


@lru_cache(maxsize=12)
def _state(season: str, theft_aware: bool, intensity: float) -> OperatingState:
    hidden = None
    if theft_aware:
        from cascadeguard.dashboard.data import hidden_load_vector
        hidden = hidden_load_vector(season, intensity)
        if hidden is None:
            raise ValueError("theft_aware requires the P4 pipeline outputs (ntl_ratio_by_substation.parquet)")
    return build_state(season, hidden, label="aware" if hidden else "scada")


@lru_cache(maxsize=1)
def _case_library():
    for candidate in (
        Path(__file__).resolve().parents[2] / "data" / "models" / "mitigation" / "cascade_case_library.pkl",
        Path("data/mitigation/cascade_case_library.pkl"),
        Path(__file__).resolve().parents[2] / "data" / "mitigation" / "cascade_case_library.pkl",
    ):
        if candidate.exists():
            try:
                with open(candidate, "rb") as f:
                    return pickle.load(f)
            except Exception:
                return None
    return None


def _verification_status(stage: str, verified: bool) -> str:
    if not verified:
        return "unverified"
    if stage == "fallback_greedy":
        return "fallback_verified"
    return "verified"


def mitigation_request(
    snapshot: dict[str, Any],
    with_brief: bool = False,
    use_retrieval: bool = True,
    retrieval_k: int = 3,
) -> dict[str, Any]:
    season = str(snapshot["season"])
    if season not in SEASONS:
        raise ValueError(f"season must be one of {SEASONS}")
    lines = [int(x) for x in snapshot.get("lines", [])]
    tie_loss = bool(snapshot.get("tie_loss", False))
    if not lines and not tie_loss:
        raise ValueError("give at least one line index in snapshot.lines or tie_loss=true")
    state = _state(season, bool(snapshot.get("theft_aware", False)), float(snapshot.get("intensity", 3.0)))
    if any(l < 0 or l >= len(state.net.line) for l in lines):
        raise ValueError(f"line indices must be in [0, {len(state.net.line) - 1}]")
    event = Event(lines, tie_loss)

    library = _case_library() if use_retrieval else None
    if library is not None and getattr(library, "cases", None):
        res = warm_mitigate(state, event, library, k=retrieval_k)
        matches = res.get("matches", [])
        retrieved_case_ids = [m["case_id"] for m in matches]
        precedent_case_id = res.get("precedent")
        retrieval_used = True
    else:
        res = mitigate(state, event)
        retrieved_case_ids = []
        precedent_case_id = None
        retrieval_used = False

    rec = res["recommendation"]
    ver_status = _verification_status(res["stage"], bool(rec["verified"]))
    out = {"season": season, "event": event.as_dict(), "stage": res["stage"],
           "verification_status": ver_status,
           "retrieval_used": retrieval_used,
           "retrieved_case_ids": retrieved_case_ids,
           "precedent_case_id": precedent_case_id,
           "before": {k: res["before"][k] for k in ("total_lost_mw", "load_lost_pct", "max_loading_pct", "cascade",
                                                 "ufls_mw", "verified", "trip_sequence", "critical_lines")},
           "recommendation": {k: rec[k] for k in ("actions", "verified", "total_lost_mw", "load_lost_pct",
                                                  "max_loading_pct", "hydro_mw", "tie_mw", "n_actions")},
           "action_text": describe_actions(rec["actions"], rec, state), "hydro_bounds": state.hydro.as_dict(),
           "hidden_load_mw": state.hidden_mw, "requires_operator_approval": True, "advisory": ADVISORY}
    if with_brief:
        from cascadeguard.copilot.brief import build_facts, generate_brief
        facts = build_facts(event.as_dict(), season, res["before"], rec, res["stage"], out["action_text"],
                            state.hydro.as_dict())
        out["brief"] = generate_brief(facts)
    return out
