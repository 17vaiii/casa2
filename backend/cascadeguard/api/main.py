# OWNER: P2 | STATUS: ACTIVE
"""FastAPI service contract for CascadeGuard's local-first platform."""

from __future__ import annotations

from functools import lru_cache
import os
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import numpy as np
import torch

from cascadeguard.api.audit import create_recommendation, get_audit, record_verification

app = FastAPI(
    title="CascadeGuard API",
    version="0.1.0",
    description=("Simulation and decision-support API. Recommendations are advisory; "
                 "they require operator review and simulator verification."),
)

# The separate React/Vite frontend runs on a different local origin. Keep the
# allow-list configurable for deployment while making the documented local
# development setup work out of the box.
_cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CASCADEGUARD_CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)


class DataRequest(BaseModel):
    request_id: str | None = None
    snapshot: dict[str, Any] = Field(default_factory=dict)
    scenario_ids: list[str] = Field(default_factory=list)
    options: dict[str, Any] = Field(default_factory=dict)


class RecommendationAuditRequest(BaseModel):
    recommendation: dict[str, Any] | list[Any] | str
    data_refs: list[str] = Field(default_factory=list)
    data_fingerprint: str | None = None


class VerificationRequest(BaseModel):
    verified: bool
    outcome: str
    details: dict[str, Any] = Field(default_factory=dict)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "storage_mode": "local"}


def _dependency_unavailable(component: str) -> None:
    raise HTTPException(
        status_code=503,
        detail={"code": "dependency_not_ready", "component": component,
                "message": f"{component} is not registered yet; the endpoint contract is available."},
    )


@lru_cache(maxsize=1)
def _load_p3_model() -> tuple[Any, float, float, dict[str, Any]] | None:
    """Load CascadeGNN model, calibration parameters, and provenance if trained."""
    checkpoint_path = Path("data/models/cascade_gnn.pt")
    if not checkpoint_path.exists():
        checkpoint_path = Path(__file__).resolve().parents[2] / "data" / "models" / "cascade_gnn.pt"
    if not checkpoint_path.exists():
        return None
    try:
        from cascadeguard.cascade_ml.gnn import CascadeGNN
        device = "cpu"
        ckpt = torch.load(checkpoint_path, map_location=device, weights_only=True)
        model = CascadeGNN(**ckpt.get("model_config", {})).to(device)
        model.load_state_dict(ckpt.get("model_state", ckpt))
        model.eval()
        temperature = float(ckpt.get("temperature", 1.0))
        conformal_q = float(ckpt.get("conformal_q", 10.0))
        provenance = dict(ckpt.get("provenance", {}))
        return model, temperature, conformal_q, provenance
    except Exception:
        return None


@app.post("/api/predict")
def predict(req: DataRequest) -> dict[str, Any]:
    p3_res = _load_p3_model()
    if p3_res is None:
        _dependency_unavailable("cascade predictor (P3)")

    model, temperature, conformal_q, provenance = p3_res
    if not req.snapshot:
        raise HTTPException(status_code=400, detail="Missing required 'snapshot' object in request body")

    try:
        from cascadeguard.cascade_ml.graph_builder import build_graph
        from cascadeguard.cascade_ml.explain import CascadeExplainer

        g = build_graph(req.snapshot, include_targets=False)
        with torch.no_grad():
            out = model(
                x=g.x,
                edge_index=g.edge_index,
                edge_attr=g.edge_attr,
                line_from=g.edge_index[0, :g.num_lines],
                line_to=g.edge_index[1, :g.num_lines],
                line_features=g.line_features,
            )

        line_logits = out["line_logits"].cpu().numpy()
        calibrated_probs = 1.0 / (1.0 + np.exp(-line_logits / max(temperature, 1e-4)))

        pred_loss = float(out["load_loss_mw"].item())
        pred_size = float(out["cascade_size"].item())
        has_casc_prob = float(out["has_cascade_prob"].item())

        lower_loss = max(0.0, pred_loss - conformal_q)
        upper_loss = pred_loss + conformal_q

        line_probs_dict = {
            f"line_{i}": round(float(calibrated_probs[i]), 4)
            for i in range(len(calibrated_probs))
        }

        # Explain top critical lines
        explainer = CascadeExplainer(model)
        explanation = explainer.explain_scenario(g, top_k_lines=5)
        line_id_to_pos = {int(lid): idx for idx, lid in enumerate(g.line_ids.tolist())}
        critical_lines = []
        for item in explanation["critical_propagation_lines"]:
            lid = int(item["line_index"])
            pos = line_id_to_pos.get(lid)
            cal_prob = round(float(calibrated_probs[pos]), 4) if pos is not None else item["failure_probability"]
            critical_lines.append({
                **item,
                "name": f"Line {lid}",
                "failure_probability": cal_prob,
            })

        return {
            "scenario_id": req.snapshot.get("scenario_id", "live_query"),
            "predicted_cascade_size": round(pred_size, 2),
            "predicted_load_lost_mw": round(pred_loss, 2),
            "load_loss_conformal_interval": [round(lower_loss, 2), round(upper_loss, 2)],
            "has_cascade_prob": round(has_casc_prob, 4),
            "line_failure_probabilities": line_probs_dict,
            "critical_lines": critical_lines,
            "confidence": {
                "conformal_coverage": 0.90,
                "temperature": round(temperature, 4),
            },
            "model_version": "cascade_gnn_v1",
            "provenance": provenance,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Prediction failed: {str(e)}")


@app.post("/api/screen")
def screen(req: DataRequest) -> dict[str, Any]:
    p3_res = _load_p3_model()
    if p3_res is None:
        _dependency_unavailable("N-k screening model (P3)")

    model, _, _, provenance = p3_res
    if not req.snapshot:
        raise HTTPException(status_code=400, detail="Missing required 'snapshot' object in request body")

    try:
        from cascadeguard.cascade_ml.screening import (
            ContingencyScreener,
            generate_bounded_candidates,
            verify_shortlisted_contingencies,
        )
        screener = ContingencyScreener(model)
        k = int(req.options.get("k", 1))
        max_candidates = int(req.options.get("max_candidates", 200))
        seed = int(req.options.get("seed", 42))
        grid_id = str(req.options.get("grid_id", req.snapshot.get("grid_id", "corridor_v0")))
        verify = bool(req.options.get("verify", True))

        candidate_trips = req.options.get("candidate_trips")
        if not candidate_trips:
            candidate_trips = generate_bounded_candidates(
                req.snapshot, k=k, max_candidates=max_candidates, seed=seed
            )

        top_k = int(req.options.get("top_k", 10))
        res = screener.screen_contingencies(req.snapshot, candidate_trips, top_k=top_k)
        res["scenario_id"] = req.snapshot.get("scenario_id", "live_query")
        res["season"] = req.snapshot.get("season")
        res["load_scale"] = req.snapshot.get("load_scale", 1.0)
        res["k"] = k
        res["grid_id"] = grid_id
        res["model_version"] = "cascade_gnn_v1"
        res["provenance"] = provenance
        if verify:
            res["shortlisted_verified"] = verify_shortlisted_contingencies(
                req.snapshot, res["top_contingencies"], grid_id=grid_id
            )
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Screening failed: {str(e)}")


class StressRequest(BaseModel, extra="forbid"):
    season: Literal["monsoon", "post_monsoon", "summer"]
    demand: Literal[0.9, 1.0, 1.1]
    rating: Literal[0.4, 0.5, 0.55, 0.6, 1.0]
    intensity: float = Field(ge=0, le=5, multiple_of=0.25)
    section: int = Field(ge=0, le=37)
    circuit: Literal["A", "B", "Both", "Tie"]


@app.post("/api/stress-compare")
def stress_compare(req: StressRequest) -> dict[str, Any]:
    """Recompute two advisory plans and replay them on the same simulated demand."""
    from cascadeguard.mitigation.network import Event
    from cascadeguard.mitigation.stress import run_live
    a = 2 * req.section
    lines = {"A": [a], "B": [a + 1], "Both": [a, a + 1], "Tie": []}
    event = Event(lines[req.circuit], req.circuit == "Tie")
    try:
        return run_live(req.season, req.demand, req.rating, req.intensity, event)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/mitigate")
def mitigate(req: DataRequest) -> dict[str, Any]:
    """P5 verified minimal mitigation. ``snapshot`` = {season, lines: [int], tie_loss: bool,
    theft_aware: bool, intensity: float}; ``options.brief`` adds the cited copilot brief.

    Advisory only; every response is written to the audit log with its verification result.
    """
    try:
        from cascadeguard.mitigation.service import mitigation_request
    except ImportError:
        _dependency_unavailable("mitigation optimizer (P5)")
    if not req.snapshot.get("season"):
        raise HTTPException(status_code=400, detail="snapshot.season and snapshot.lines / tie_loss are required")
    try:
        use_retrieval = bool(req.options.get("use_retrieval", True))
        retrieval_k = int(req.options.get("retrieval_k", 3))
        result = mitigation_request(
            req.snapshot,
            with_brief=bool(req.options.get("brief", False)),
            use_retrieval=use_retrieval,
            retrieval_k=retrieval_k,
        )
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    rec = result["recommendation"]
    audit = create_recommendation(
        {
            "kind": "corridor_mitigation",
            "scenario_inputs": req.snapshot,
            "event": result["event"],
            "stage": result["stage"],
            "verification_status": result["verification_status"],
            "retrieval_used": result["retrieval_used"],
            "retrieved_case_ids": result["retrieved_case_ids"],
            "precedent_case_id": result["precedent_case_id"],
            "actions": rec["actions"],
            "verified": rec["verified"],
            "advisory": result["advisory"],
        },
        [result["event"]["label"], result["season"], *result["retrieved_case_ids"]],
    )
    record_verification(
        audit["audit_id"],
        {
            "verified": bool(rec["verified"]),
            "outcome": result["stage"],
            "verification_status": result["verification_status"],
            "details": {
                "load_lost_pct": rec["load_lost_pct"],
                "total_lost_mw": rec["total_lost_mw"],
                "max_loading_pct": rec["max_loading_pct"],
            },
        },
    )
    return {**result, "audit_id": audit["audit_id"]}


@app.post("/api/theft-score")
def theft_score(req: DataRequest) -> dict[str, Any]:
    """P4 theft leads. ``snapshot`` = {readings, history_end, tamper_events?}; ``options.top_k``.

    Leads are advisory and require field inspection; each response is written to the audit log
    (consumer IDs and a payload fingerprint only, never raw meter reads).
    """
    from cascadeguard.theft.service import BundleMissing, load_bundle, score_consumers
    try:
        load_bundle()
    except BundleMissing:
        _dependency_unavailable("theft scoring model (P4)")
    if not req.snapshot.get("readings"):
        raise HTTPException(status_code=400, detail="snapshot.readings (interval meter rows) is required")
    try:
        result = score_consumers({**req.snapshot, "top_k": req.options.get("top_k", req.snapshot.get("top_k", 20))})
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    import hashlib
    import json as _json
    fingerprint = "sha256:" + hashlib.sha256(_json.dumps(req.snapshot, sort_keys=True, default=str)
                                             .encode("utf-8")).hexdigest()
    audit = create_recommendation(
        {"kind": "theft_inspection_leads", "model_version": result["model_version"],
         "leads": [{"consumer_id": lead["consumer_id"], "score": lead["score"],
                    "confidence": lead["confidence"]} for lead in result["leads"]]},
        [lead["consumer_id"] for lead in result["leads"]], fingerprint)
    return {**result, "audit_id": audit.get("audit_id")}


@app.post("/api/audit/recommendations", status_code=201)
def audit_recommendation(request: RecommendationAuditRequest) -> dict[str, Any]:
    return create_recommendation(request.recommendation, request.data_refs,
                                 request.data_fingerprint)


@app.post("/api/audit/recommendations/{audit_id}/verification")
def verify_recommendation(audit_id: str, request: VerificationRequest) -> dict[str, Any]:
    result = record_verification(audit_id, request.model_dump())
    if result is None:
        raise HTTPException(status_code=404, detail="audit record not found")
    return result


@app.get("/api/audit/recommendations/{audit_id}")
def read_audit_record(audit_id: str) -> dict[str, Any]:
    result = get_audit(audit_id)
    if result is None:
        raise HTTPException(status_code=404, detail="audit record not found")
    return result
