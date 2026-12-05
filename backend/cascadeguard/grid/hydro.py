# OWNER: P1 | STATUS: ACTIVE
"""Seasonal hydro dispatch constraints for Sharavathi corridor.

Implements P1-5: Linganamakki reservoir parameters, ramp rates, daily energy budgets,
and feasible generation dispatch under hydrological limits.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import yaml

HYDRO_LIMITS_PATH = Path(__file__).resolve().parents[2] / "configs" / "hydro" / "hydro_limits.yaml"


@dataclass
class ReservoirConfig:
    name: str = "Linganamakki"
    full_capacity_mcm: float = 4482.0
    min_operating_mcm: float = 1500.0
    turbine_capacity_mw: float = 1035.0
    efficiency: float = 0.88
    head_m: float = 335.0
    source: str = "assumed"
    max_ramp_up_mw_per_min: float = 15.0
    max_ramp_down_mw_per_min: float = 20.0
    max_daily_energy_mwh: float = 18000.0


def load_reservoir_config(path: Path = HYDRO_LIMITS_PATH) -> ReservoirConfig:
    """Read reservoir parameters and operating limits from YAML."""
    with path.open(encoding="utf-8") as stream:
        config = yaml.safe_load(stream)
    return ReservoirConfig(**config["reservoir"], **config["limits"])


@dataclass
class HydroDispatchState:
    energy_used_mwh: float = 0.0
    previous_mw: float | None = None
    reservoir_mcm: float | None = None


@dataclass(frozen=True)
class HydroDispatch:
    target_mw: float
    dispatched_mw: float
    limited_by: str | None
    energy_used_mwh: float
    reservoir_mcm: float | None = None


def dispatch_hydro(
    target_mw: float,
    season_max_mw: float,
    season_min_mw: float,
    ramp_limit_mw: float,
    daily_energy_limit_mwh: float,
    state: HydroDispatchState,
    duration_hours: float = 1.0,
    *,
    ramp_window_minutes: float | None = None,
) -> tuple[HydroDispatch, HydroDispatchState]:
    """Calculate feasible dispatch bounded by turbine, ramp, and reservoir daily energy."""
    p_req = max(0.0, float(target_mw))
    limited_by: str | None = None
    reservoir = load_reservoir_config()
    ramp_minutes = duration_hours * 60 if ramp_window_minutes is None else ramp_window_minutes
    season_max_mw = min(season_max_mw, reservoir.turbine_capacity_mw)
    season_min_mw = min(season_min_mw, season_max_mw)
    daily_energy_limit_mwh = min(daily_energy_limit_mwh, reservoir.max_daily_energy_mwh)

    # Ramp rate constraints
    if state.previous_mw is not None:
        ramp_up = min(ramp_limit_mw, reservoir.max_ramp_up_mw_per_min * ramp_minutes)
        ramp_down = min(ramp_limit_mw, reservoir.max_ramp_down_mw_per_min * ramp_minutes)
        if state.reservoir_mcm is not None and state.reservoir_mcm <= reservoir.min_operating_mcm:
            ramp_up = 0.0
        p_max_ramp = state.previous_mw + ramp_up
        p_min_ramp = max(0.0, state.previous_mw - ramp_down)
        if p_req > p_max_ramp:
            p_req = p_max_ramp
            limited_by = "ramp_up"
        elif p_req < p_min_ramp:
            p_req = p_min_ramp
            limited_by = "ramp_down"

    # Season capacity limits
    if p_req > season_max_mw:
        p_req = season_max_mw
        limited_by = "capacity_max"
    elif p_req < season_min_mw and (state.previous_mw is None or season_min_mw <= p_max_ramp):
        p_req = season_min_mw
        limited_by = "capacity_min"

    # Daily energy budget
    energy_headroom = max(0.0, daily_energy_limit_mwh - state.energy_used_mwh)
    p_max_energy = energy_headroom / max(duration_hours, 1e-3)
    if p_req > p_max_energy:
        p_req = p_max_energy
        limited_by = "daily_energy_limit"

    new_used = state.energy_used_mwh + p_req * duration_hours
    new_state = HydroDispatchState(
        energy_used_mwh=new_used,
        previous_mw=p_req,
        reservoir_mcm=state.reservoir_mcm,
    )

    result = HydroDispatch(
        target_mw=round(float(target_mw), 2),
        dispatched_mw=round(float(p_req), 2),
        limited_by=limited_by,
        energy_used_mwh=round(new_used, 2),
        reservoir_mcm=state.reservoir_mcm,
    )
    return result, new_state
