"""``TwinModel``: the twin's own network, updated from telemetry by WLS state estimation.

This module must never import or receive the truth grid. Its only input is ``Telemetry``;
``test_twin.py`` enforces that.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass
import logging

import numpy as np
import pandapower as pp
from pandapower.estimation import estimate
import pandas as pd

from cascadeguard.sim.islanding import detect_islands, island_has_generation
from cascadeguard.twin.measurements import Telemetry, bus_q_without_banks, meter_channels
from cascadeguard.twin.network import build_net, season_plan

log = logging.getLogger(__name__)
VIRTUAL_INDEX = 1000                    # measurement rows from here on are tap zero-injections
VIRTUAL_SIGMA_MW = 0.001                # the value pandapower's own zero-injection option uses


@dataclass(frozen=True)
class Observability:
    n_measurements: int                 # meter readings that reached the estimator
    n_virtual: int                      # P = 0 and Q = 0 at each energised tap bus
    n_states: int                       # 2n - k: one magnitude and angle per bus, minus the reference angle
    observable: bool


@dataclass(frozen=True)
class Estimate:
    status: str                         # "ok", "unobservable" or "diverged"
    iterations: int | None
    vm_pu: np.ndarray
    loading_pct: np.ndarray
    observability: Observability


def refresh_load_metadata(net: pp.pandapowerNet) -> None:
    """The cascade engine reads totals from the net's metadata, not from the load table."""
    net["total_load_mw"] = float(net.load.p_mw.sum())
    net["bus_loads_mw"] = {int(b): float(p) for b, p in zip(net.load.bus, net.load.p_mw)}


class TwinModel:
    def __init__(self, season: str) -> None:
        self.plan = season_plan(season)
        self.net = build_net(season)
        self.channels = meter_channels(self.net)
        substations = {int(self.net["name_to_idx"][k]) for k in self.net["name_to_idx"] if not k.startswith("TAP_")}
        self.taps = np.array([b for b in self.net.bus.index if b not in substations])
        for c in self.channels:
            pp.create_measurement(self.net, c.kind, c.element_type, 0.0, 1.0, c.element, side=c.side,
                                  index=c.index, name=c.label)
        for i, tap in enumerate(self.taps):
            for j, kind in enumerate("pq"):
                pp.create_measurement(self.net, kind, "bus", 0.0, VIRTUAL_SIGMA_MW, int(tap),
                                      index=VIRTUAL_INDEX + 2 * i + j,
                                      name=f"{self.net.bus.name[tap]} zero {kind.upper()} injection")
        rows = self.net.measurement
        self.virtual_rows = rows[rows.index >= VIRTUAL_INDEX].copy()
        self._rows = rows[rows.index < VIRTUAL_INDEX].copy()    # refilled each tick; creating rows is slow
        self._warm_for: np.ndarray | None = None    # energised buses the last estimate covered

    def estimate(self, telemetry: Telemetry) -> Estimate:
        """Update topology and measurements, then estimate the state. Never raises."""
        net = self.net
        self._apply_status(telemetry)
        live = net.bus.in_service.to_numpy()
        usable = self._usable(telemetry)
        observability = self._observability(live, usable)
        if not observability.observable:
            return self._no_estimate("unobservable", observability)
        self._set_measurements(telemetry, usable)
        iterations = self._run_wls(live)
        if iterations is None:
            return self._no_estimate("diverged", observability)
        return self.read_estimate(iterations, observability)

    def read_estimate(self, iterations: int | None, observability: Observability) -> Estimate:
        """Package what is currently in the net's ``res_*_est`` tables."""
        net, live = self.net, self.net.bus.in_service.to_numpy()
        vm = np.where(live, net.res_bus_est.vm_pu.to_numpy(), np.nan)
        loading = np.where(self.carrying(live), net.res_line_est.loading_percent.to_numpy(), np.nan)
        return Estimate("ok", iterations, vm, loading, observability)

    def label(self, index: int) -> str:
        """Name of a measurement row, real or virtual."""
        rows = self._rows if index < VIRTUAL_INDEX else self.virtual_rows
        return str(rows.at[index, "name"])

    def solvable_net(self) -> pp.pandapowerNet | None:
        """A solved power-flow copy of the estimated state, for what-if studies.

        Loads come from the estimated injections (plus the metered tie import at its bus), so the
        unmetered substation is included. Loads without supply are unknown and set to zero.
        """
        net = copy.deepcopy(self.net)
        net.ext_grid["vm_pu"] = float(net.res_bus_est.vm_pu.at[net.ext_grid.bus.iloc[0]])
        tie = net.sgen.loc[net["tie_sgen_idx"]]
        for row, bus in net.load.bus.items():
            p = q = 0.0
            if net.bus.in_service[bus]:
                p = float(net.res_bus_est.p_mw[bus]) + (tie.p_mw if tie.bus == bus and tie.in_service else 0.0)
                q = bus_q_without_banks(net, bus, "_est")
            net.load.at[row, "p_mw"], net.load.at[row, "q_mvar"] = max(p, 0.0), q
        refresh_load_metadata(net)
        try:
            pp.runpp(net, algorithm="nr", init="dc", max_iteration=30, numba=False)
        except pp.LoadflowNotConverged:
            return None
        return net

    def _run_wls(self, live: np.ndarray) -> int | None:
        """Run ``estimate``; returns the iteration count or ``None``.

        Starts from the previous estimate while the energised area is unchanged (about half the
        iterations) and falls back to a flat start.
        """
        net, warm = self.net, np.array_equal(self._warm_for, live)
        self._warm_for = None
        for init in ("results", "flat") if warm else ("flat",):
            try:
                # pandapower assigns into filtered copies; the pandas warning is noise here.
                with pd.option_context("mode.chained_assignment", None):
                    result = estimate(net, algorithm="wls", init=init, maximum_iterations=25,
                                      zero_injection=self.taps[live[self.taps]])
            except Exception:
                log.exception("state estimation raised")
                continue
            if result["success"]:
                # ``init="results"`` reads res_bus, which in this net only ever holds estimates.
                net.res_bus = net.res_bus_est[["vm_pu", "va_degree"]].copy()
                self._warm_for = live.copy()
                return int(result["num_iterations"])
        return None

    # --- telemetry into the model --------------------------------------------------------------

    def _apply_status(self, telemetry: Telemetry) -> None:
        net = self.net
        net.line["in_service"] = list(telemetry.line_in_service)
        net.shunt["in_service"] = list(telemetry.caps_in_service)
        net.sgen.at[net["tie_sgen_idx"], "p_mw"] = telemetry.tie_mw
        net.sgen.at[net["tie_sgen_idx"], "in_service"] = telemetry.tie_in_service
        net.bus["in_service"] = True
        for island in detect_islands(net):
            if not island_has_generation(net, island):
                net.bus.loc[list(island), "in_service"] = False

    def carrying(self, live: np.ndarray) -> np.ndarray:
        line = self.net.line
        return line.in_service.to_numpy() & live[line.from_bus.to_numpy()] & live[line.to_bus.to_numpy()]

    def _usable(self, telemetry: Telemetry) -> np.ndarray:
        live = self.net.bus.in_service.to_numpy()
        carrying = self.carrying(live)
        placed = [live[c.element] if c.element_type == "bus" else carrying[c.element] for c in self.channels]
        return np.array(placed) & np.isfinite(telemetry.values)

    def _set_measurements(self, telemetry: Telemetry, usable: np.ndarray) -> None:
        rows = self._rows.copy()
        rows["value"], rows["std_dev"] = telemetry.values, telemetry.std_devs
        self.net.measurement = rows[usable]

    # --- observability -------------------------------------------------------------------------

    def _observability(self, live: np.ndarray, usable: np.ndarray) -> Observability:
        """Count measurements against 2n - k, then test rank.

        The count is necessary but not sufficient (it passes with no voltage meter at all), so the
        rank of the decoupled P-angle and Q-voltage models is tested as well. Both depend only on
        which meters report and how the buses are connected.
        """
        net, n = self.net, len(self.net.bus)
        n_live = int(live.sum())
        taps = self.taps[live[self.taps]]
        n_real, n_virtual, n_states = int(usable.sum()), 2 * len(taps), 2 * n_live - 1
        if n_real + n_virtual < n_states:
            return Observability(n_real, n_virtual, n_states, False)
        carrying = self.carrying(live)
        ends = net.line[["from_bus", "to_bus"]].to_numpy()
        flow = np.zeros((len(ends), n))
        flow[np.arange(len(ends)), ends[:, 0]] = 1.0
        flow[np.arange(len(ends)), ends[:, 1]] = -1.0
        laplacian = flow[carrying].T @ flow[carrying]
        active, reactive = [laplacian[taps]], [laplacian[taps]]
        for c in np.array(self.channels, dtype=object)[usable]:
            row = flow[[c.element]] if c.element_type == "line" else \
                np.eye(n)[[c.element]] if c.kind == "v" else laplacian[[c.element]]
            (active if c.kind == "p" else reactive).append(row)
        slack = int(net.ext_grid.bus.iloc[0])
        angle_columns = live & (np.arange(n) != slack)
        observable = (np.linalg.matrix_rank(np.vstack(active)[:, angle_columns]) == n_live - 1
                      and np.linalg.matrix_rank(np.vstack(reactive)[:, live]) == n_live)
        return Observability(n_real, n_virtual, n_states, bool(observable))

    def _no_estimate(self, status: str, observability: Observability) -> Estimate:
        return Estimate(status, None, np.full(len(self.net.bus), np.nan), np.full(len(self.net.line), np.nan),
                        observability)
