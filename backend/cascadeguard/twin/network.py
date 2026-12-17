"""Network construction and the dispatch rule shared by the truth grid and the twin model.

Both nets come from ``build_corridor_network()``. P5's documented grid tie at NELAMANGALA is added
because the mitigation actions change its import. Nothing here holds state or reads results, so
sharing this module does not let the twin see the truth grid.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import pandapower as pp

from cascadeguard.grid.corridor_model import build_corridor_network, load_corridor_config
from cascadeguard.grid.hydro import load_reservoir_config
from cascadeguard.grid.seasons import load_season_profiles
from cascadeguard.mitigation import load_config
from cascadeguard.mitigation.network import build_state

SEASONS = ("monsoon", "post_monsoon", "summer")


@dataclass(frozen=True)
class SeasonPlan:
    """What the control room knows in advance: load level, hydro schedule, tie limits, capacitor plan."""

    season: str
    load_scale: float
    hydro_schedule_mw: float
    hydro_capacity_mw: float
    tie_bus: str
    tie_min_mw: float
    tie_max_mw: float
    caps_out: tuple[str, ...]

    def tie_schedule(self, load_mw: float, delta_mw: float = 0.0) -> float:
        """Import that covers load above the hydro schedule, plus any operator change."""
        return float(np.clip(load_mw - self.hydro_schedule_mw + delta_mw, self.tie_min_mw, self.tie_max_mw))


@lru_cache(maxsize=len(SEASONS))
def season_plan(season: str) -> SeasonPlan:
    """Take the schedule from P5's seasonal pre-contingency state so fork and twin agree."""
    if season not in SEASONS:
        raise ValueError(f"season must be one of {SEASONS}")
    state, tie = build_state(season), load_config()["grid_tie"]
    profile = load_season_profiles()[season]
    return SeasonPlan(
        season=season,
        load_scale=float(profile.corridor_load_scale),
        hydro_schedule_mw=float(state.hydro.base_mw),
        hydro_capacity_mw=min(profile.max_generation_mw, load_reservoir_config().turbine_capacity_mw),
        tie_bus=str(tie["bus"]),
        tie_min_mw=float(tie["min_import_mw"]),
        tie_max_mw=float(tie["max_import_mw"]),
        caps_out=tuple(state.net["capacitors_switched_out"]),
    )


def build_net(season: str) -> pp.pandapowerNet:
    """A fresh corridor net with the grid tie added and the season's capacitor plan applied."""
    plan = season_plan(season)
    net = build_corridor_network()
    net["tie_sgen_idx"] = int(pp.create_sgen(net, bus=net["name_to_idx"][plan.tie_bus], p_mw=0.0, q_mvar=0.0,
                                             name="STATE_GRID_TIE"))
    net.shunt.loc[net.shunt.name.isin(plan.caps_out), "in_service"] = False
    net["season_name"] = season
    return net


@lru_cache(maxsize=1)
def voltage_limits() -> tuple[float, float]:
    limits = load_corridor_config()["voltage_limits_pu"]
    return float(limits["min"]), float(limits["max"])


@lru_cache(maxsize=1)
def metered_substations() -> tuple[str, ...]:
    return tuple(b["id"] for b in load_corridor_config()["buses"] if b["metered"])
