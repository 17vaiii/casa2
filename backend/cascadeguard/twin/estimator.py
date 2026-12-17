"""``TwinModel``: the twin's own network, updated from telemetry by WLS state estimation.

This module must never import or receive the truth grid. Its only input is ``Telemetry``;
``test_twin.py`` enforces that.
"""

from __future__ import annotations

from dataclasses import dataclass
import logging

import numpy as np
import pandapower as pp
from pandapower.estimation import estimate
import pandas as pd

from cascadeguard.sim.islanding import detect_islands, island_has_generation
from cascadeguard.twin.measurements import Telemetry, meter_channels
from cascadeguard.twin.network import build_net, season_plan

log = logging.getLogger(__name__)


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
        self._rows = self.net.measurement.copy()    # refilled each tick; creating rows is slow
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
        vm = np.where(live, net.res_bus_est.vm_pu.to_numpy(), np.nan)
        loading = np.where(self._carrying(live), net.res_line_est.loading_percent.to_numpy(), np.nan)
        return Estimate("ok", iterations, vm, loading, observability)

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

    def _carrying(self, live: np.ndarray) -> np.ndarray:
        line = self.net.line
        return line.in_service.to_numpy() & live[line.from_bus.to_numpy()] & live[line.to_bus.to_numpy()]

    def _usable(self, telemetry: Telemetry) -> np.ndarray:
        live = self.net.bus.in_service.to_numpy()
        carrying = self._carrying(live)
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
        carrying = self._carrying(live)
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
