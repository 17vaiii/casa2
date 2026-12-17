"""What-if forks of the estimated state, and applying their verified recommendations.

``mitigation_request`` (P5, unchanged) plans for the season's nominal peak state: its interface
takes only the season and the event. Its actions are therefore replayed on the fork, which is a
copy of the twin's *estimated* state, with P5's own ``evaluate_outcome``. Only a recommendation
that passes both checks may be applied to the grid.
"""

from __future__ import annotations

from dataclasses import dataclass
import logging
from typing import Any

import numpy as np
import pandapower as pp

from cascadeguard.grid.seasons import load_season_profiles
from cascadeguard.mitigation import load_config
from cascadeguard.mitigation.hydro_redispatch import hydro_bounds
from cascadeguard.mitigation.network import Actions, Event, OperatingState, evaluate_outcome
from cascadeguard.mitigation.service import mitigation_request
from cascadeguard.twin.network import SeasonPlan

log = logging.getLogger(__name__)
OUTCOME_KEYS = ("verified", "total_lost_mw", "explicit_shed_mw", "ufls_mw", "cascade_loss_mw",
                "max_loading_pct", "vm_min", "vm_max", "hydro_mw")


@dataclass
class ForkJob:
    """Everything a fork needs, copied at the tick it was requested. Runs outside the tick loop."""

    fork_id: str
    run_id: int
    tick: int
    sim_time: str
    season: str
    lines: list[int]
    tie_loss: bool
    net: pp.pandapowerNet               # solved copy of the estimated state; owned by the job
    plan: SeasonPlan
    hour: float
    tie_delta_mw: float                 # operator changes already in force

    def run(self) -> dict[str, Any]:
        base = {"fork_id": self.fork_id, "run_id": self.run_id, "tick": self.tick, "sim_time": self.sim_time,
                "event": {"lines": self.lines, "tie_loss": self.tie_loss}}
        try:
            return {**base, "status": "ready", **self._run()}
        except Exception as exc:                        # reported to the operator, never raised
            log.exception("fork %s failed", self.fork_id)
            return {**base, "status": "failed", "apply_allowed": False, "refusal": f"fork failed: {exc}"}

    def _run(self) -> dict[str, Any]:
        result = mitigation_request({"season": self.season, "lines": self.lines, "tie_loss": self.tie_loss})
        rec = result["recommendation"]
        state, event = self._state(), Event(self.lines, self.tie_loss)
        before = evaluate_outcome(state, event, Actions())
        replay = evaluate_outcome(state, event, Actions.from_dict(rec["actions"]))
        actions = replay["actions"]                    # including any voltage control P5 added
        refusal = None
        if not rec["verified"]:
            refusal = f"P5 could not verify a plan for this event ({result['stage']})."
        elif before["verified"] and _count(actions) > 0:
            shed = sum(actions["shed_mw"].values())
            refusal = ("On the twin's estimated state this event needs no action (it verifies without one); "
                       "the plan was made for the season's nominal peak"
                       + (f" and would shed {shed:.0f} MW needlessly." if shed else " and is not needed now."))
        elif not replay["verified"]:
            refusal = "The plan fails on the twin's estimated state: " + _why(replay, state) + "."
        elif _count(actions) == 0:
            refusal = "No action is needed, so there is nothing to apply."
        return {
            "stage": result["stage"],
            "verification_status": result["verification_status"],
            "verified_nominal": bool(rec["verified"]),
            "verified_on_twin": bool(replay["verified"]),
            "apply_allowed": refusal is None,
            "refusal": refusal,
            "actions": actions,
            "action_text": result["action_text"],
            "twin_before": {k: before.get(k) for k in OUTCOME_KEYS},
            "twin_after": {k: replay.get(k) for k in OUTCOME_KEYS},
            "hydro_max_mw": state.hydro.max_mw,
            "advisory": result["advisory"],
        }

    def _state(self) -> OperatingState:
        """P5's operating-state object built around the fork instead of the nominal peak."""
        net, cfg = self.net, load_config()
        cfg["dispatch"]["hour_of_day"] = self.hour
        tie_index = net["tie_sgen_idx"]
        tie_now = float(net.sgen.at[tie_index, "p_mw"]) if net.sgen.at[tie_index, "in_service"] else 0.0
        load = float(net["total_load_mw"])
        # Hydro bounds are relative to the *scheduled* hydro output. If the tie has already been
        # lost, today's hydro output includes the emergency pick-up, so take it back out.
        hydro_now = float(net.res_ext_grid.p_mw.sum())
        scheduled = hydro_now + tie_now - self.plan.tie_schedule(load, self.tie_delta_mw)
        bounds = hydro_bounds(load_season_profiles()[self.season], scheduled, cfg)
        return OperatingState(self.season, net, tie_now, bounds, load, cfg, label="twin_fork")


def _count(actions: dict[str, Any]) -> int:
    return Actions.from_dict(actions).count()


def _why(outcome: dict[str, Any], state: OperatingState) -> str:
    reasons = []
    if not outcome["converged"]:
        reasons.append("the power flow does not converge")
    if outcome["cascade"]:
        reasons.append("lines still trip")
    if outcome["ufls_mw"] > 0:
        reasons.append(f"hydro would need {outcome['hydro_mw']:.0f} MW against a limit of {state.hydro.max_mw:.0f} MW")
    if not outcome["voltage_ok"]:
        reasons.append("voltages leave the band")
    if outcome["cascade_loss_mw"] >= 0.5:
        reasons.append(f"{outcome['cascade_loss_mw']:.0f} MW is lost")
    return "; ".join(reasons) or "the simulator did not confirm it"


def outcome_checks(frame: dict[str, Any], hydro_max_mw: float, voltage_band: tuple[float, float]) -> dict[str, bool]:
    """Did the truth grid end up where the plan said it would? Read from a frame."""
    loading = [v for v in frame["line_loading_pct"] if v is not None]
    vm = [v for v in frame["bus_vm_pu_true"] if v is not None]
    converged = frame["pf_status"] == "converged"
    return {
        "converged": converged,
        "no_overload": converged and max(loading, default=0.0) < 100.0,
        "voltage_in_band": converged and voltage_band[0] <= min(vm) and max(vm) <= voltage_band[1],
        "hydro_within_limit": converged and frame["hydro_mw"] <= hydro_max_mw + 0.5,
        "no_unserved_load": frame["unserved_load_mw"] <= 0.5,
    }


def summary(frame: dict[str, Any]) -> dict[str, Any]:
    """The parts of a frame that go into the audit record."""
    loading = [v for v in frame["line_loading_pct"] if v is not None]
    vm = [v for v in frame["bus_vm_pu_true"] if v is not None]
    keys = ("tick", "sim_time", "pf_status", "total_load_mw", "shed_load_mw", "unserved_load_mw",
            "hydro_mw", "tie_mw", "tie_in_service")
    return {**{k: frame[k] for k in keys},
            "max_loading_pct": max(loading, default=None), "vm_min": min(vm, default=None),
            "vm_max": max(vm, default=None), "open_lines": [i for i, on in enumerate(frame["line_in_service"]) if not on],
            "alerts": [a["code"] for a in frame["alerts"]]}


def as_plain(value: Any) -> Any:
    """numpy scalars to Python, for JSON and pydantic."""
    if isinstance(value, dict):
        return {k: as_plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [as_plain(v) for v in value]
    if isinstance(value, np.generic):
        return value.item()
    return value
