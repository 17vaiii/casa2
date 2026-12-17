"""The simulated physical corridor (truth net).

Only :class:`~cascadeguard.twin.engine.CorridorTwin` holds a ``PhysicalGrid``. It uses it to
generate telemetry and to score the estimate; the twin model is never given a reference to it.
Each tick is an independent AC power flow (quasi-steady state): no dynamics and no relay action,
so an overloaded line raises an alert but does not trip by itself.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandapower as pp

from cascadeguard.twin.network import build_net, season_plan


HIDDEN_Q_PER_P = float(np.tan(np.arccos(0.95)))


@dataclass
class GridResult:
    converged: bool
    line_loading_pct: np.ndarray            # NaN where a line is open or dead
    bus_vm_pu: np.ndarray                   # NaN where a bus has no supply
    served_mw: float
    shed_mw: float                          # shed on purpose by an applied recommendation
    unserved_mw: float                      # lost because the bus has no supply
    hydro_mw: float
    tie_mw: float


@dataclass
class PhysicalGrid:
    season: str
    load_multiplier: float = 1.0
    net: pp.pandapowerNet = field(init=False, repr=False)
    shed_mw: dict[str, float] = field(default_factory=dict)      # operator shedding in force
    tie_delta_mw: float = 0.0
    tie_in_service: bool = True
    # Unmetered extra load by bus index (theft experiments). Served, but nobody bills or meters it.
    hidden_mw: dict[int, float] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.plan = season_plan(self.season)
        self.net = build_net(self.season)
        # Every tick scales these stored values, so scaling can never compound.
        self._base_rows = self.net.load.index.copy()
        self._base = self.net.load[["p_mw", "q_mvar"]].to_numpy(copy=True) * self.plan.load_scale
        self._load_bus = [str(self.net.bus.at[b, "name"]) for b in self.net.load.bus]
        self._hidden_rows: dict[int, int] = {}

    def set_line(self, line: int, in_service: bool) -> None:
        self.net.line.at[int(line), "in_service"] = bool(in_service)

    def demand_mw(self, factor: float) -> float:
        return float(self._base[:, 0].sum() * factor * self.load_multiplier)

    def advance(self, factor: float) -> GridResult:
        """Set loads and dispatch for one tick and solve the power flow."""
        net = self.net
        demand = self._base * factor * self.load_multiplier
        shed = np.array([self.shed_mw.get(bus, 0.0) for bus in self._load_bus])
        keep = 1.0 - np.clip(shed / np.maximum(demand[:, 0], 1e-9), 0.0, 1.0)
        net.load.loc[self._base_rows, ["p_mw", "q_mvar"]] = demand * keep[:, None]
        metered = float(net.load.p_mw.loc[self._base_rows].sum())
        shed_mw = float(demand[:, 0].sum()) - metered
        self._set_hidden()
        tie = self.plan.tie_schedule(metered, self.tie_delta_mw) if self.tie_in_service else 0.0
        net.sgen.at[net["tie_sgen_idx"], "p_mw"] = tie
        net.sgen.at[net["tie_sgen_idx"], "in_service"] = self.tie_in_service
        wanted = float(net.load.p_mw.sum())
        try:
            pp.runpp(net, algorithm="nr", init="dc", max_iteration=30, numba=False)
        except pp.LoadflowNotConverged:
            # No steady state exists: voltage collapse. Nothing is served.
            return GridResult(False, np.full(len(net.line), np.nan), np.full(len(net.bus), np.nan),
                              0.0, shed_mw, wanted, 0.0, 0.0)
        vm = net.res_bus.vm_pu.to_numpy(copy=True)
        alive = ~np.isnan(vm[net.load.bus.to_numpy()])
        loading = net.res_line.loading_percent.to_numpy(copy=True)
        loading[~net.line.in_service.to_numpy()] = np.nan
        served = float(net.load.p_mw.to_numpy()[alive].sum())
        tie_alive = not np.isnan(vm[net.sgen.at[net["tie_sgen_idx"], "bus"]])
        return GridResult(True, loading, vm, served, shed_mw, wanted - served,
                          float(net.res_ext_grid.p_mw.sum()), tie if tie_alive else 0.0)

    def _set_hidden(self) -> None:
        """Write ``hidden_mw`` into extra load rows (power factor 0.95), created on first use."""
        for bus in set(self.hidden_mw) | set(self._hidden_rows):
            if bus not in self._hidden_rows:
                self._hidden_rows[bus] = pp.create_load(self.net, bus, 0.0, name=f"hidden@{bus}")
            p_mw = float(self.hidden_mw.get(bus, 0.0))
            self.net.load.loc[self._hidden_rows[bus], ["p_mw", "q_mvar"]] = [p_mw, p_mw * HIDDEN_Q_PER_P]
