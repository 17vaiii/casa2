"""``CorridorTwin``: owns the truth grid and advances everything one tick at a time.

``step()`` is synchronous and single-threaded. Commands are only queued by ``enqueue()`` and are
applied at the start of the next ``step()``, so nothing else ever writes to the pandapower nets.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field, replace
from pathlib import Path
import threading
import time
from typing import Any

import numpy as np

from cascadeguard.twin import schema as s
from cascadeguard.twin.estimator import Estimate, TwinModel
from cascadeguard.twin.lookahead import Forecast, default_checkpoint, load_screener, look_ahead
from cascadeguard.twin.measurements import NoiseModel, Telemetry, dead_telemetry, read_meters
from cascadeguard.twin.network import metered_substations, voltage_limits
from cascadeguard.twin.physical import GridResult, PhysicalGrid
from cascadeguard.twin.profile import MINUTES_PER_DAY, daily_profile
from cascadeguard.twin.sync import check_sync, confirm_and_clean

# These take effect even while paused; everything else waits for the next live tick.
CONTROL_COMMANDS = (s.SetSpeed, s.Pause, s.Resume, s.Reset)
OVERLOAD_PCT = 100.0                    # same relay threshold as the cascade engine


@dataclass(frozen=True)
class TwinConfig:
    season: str = "post_monsoon"
    seed: int = 42
    minutes_per_tick: int = 5           # one tick is one second of wall clock at speed 1
    start_minute: int = 6 * 60
    load_multiplier: float = 1.0        # extra demand on the truth grid only (stress experiments)
    noise: NoiseModel = field(default_factory=NoiseModel)
    chi2_prob_false: float = 0.01       # false-alarm probability per tick of the sync test
    lookahead_every: int = 6            # ticks between look-ahead runs
    lookahead_horizon_min: int = 30
    checkpoint: Path = field(default_factory=default_checkpoint)


def series(values: np.ndarray, digits: int = 3) -> list[float | None]:
    return [None if np.isnan(v) else round(float(v), digits) for v in values]


class CorridorTwin:
    def __init__(self, config: TwinConfig | None = None) -> None:
        self.config = config or TwinConfig()
        self.speed = 1.0
        self.mode = "live"
        self.run_id = 0
        self._queue: deque[s.Command] = deque()
        self._lock = threading.Lock()
        self._frame: dict[str, Any] | None = None
        self._last_started: float | None = None
        load_screener(self.config.checkpoint)           # keep the slow first load out of the first tick
        self._start(self.config.season)

    def _start(self, season: str) -> None:
        self.config = replace(self.config, season=season)
        self.run_id += 1
        self.tick = 0
        self.rng = np.random.default_rng(self.config.seed)
        self.profile = daily_profile(season)
        self._truth = PhysicalGrid(season, self.config.load_multiplier)
        self._model = TwinModel(season)
        self._faults: dict[int, float] = {}
        self._lookahead = s.LookAhead(horizon_min=self.config.lookahead_horizon_min)

    # --- public API ----------------------------------------------------------------------------

    def enqueue(self, command: s.Command | dict[str, Any]) -> s.Command:
        """Validate and queue a command; it is applied at the start of the next tick."""
        if isinstance(command, dict):
            command = s.command_adapter.validate_python(command)
        with self._lock:
            self._queue.append(command)
        return command

    def snapshot(self) -> dict[str, Any] | None:
        """The latest frame, or ``None`` before the first tick."""
        return self._frame

    @property
    def minute(self) -> int:
        return (self.config.start_minute + self.tick * self.config.minutes_per_tick) % MINUTES_PER_DAY

    def step(self) -> dict[str, Any]:
        """Run one tick and return its frame. While paused, only the mode fields change."""
        started = time.perf_counter()
        self._achieved = None if self._last_started is None else 1.0 / (started - self._last_started)
        self._last_started = started
        self._apply_commands()
        if self.mode == "paused" and self._frame is not None and self._frame["run_id"] == self.run_id:
            self._frame = {**self._frame, "mode": self.mode, "speed": self.speed,
                           "pending_commands": len(self._queue)}
            return self._frame
        self.tick += 1
        timings = s.TimingsMs()
        grid = self._truth.advance(self.profile.factor(self.minute))
        timings.pf = _ms(started)
        mark = time.perf_counter()
        estimate = self._model.estimate(self._read_telemetry(grid))
        timings.se = _ms(mark)
        mark = time.perf_counter()
        estimate, sync = self._check_sync(estimate)
        timings.chi2 = _ms(mark)
        if (self.tick - 1) % self.config.lookahead_every == 0:
            mark = time.perf_counter()
            self._lookahead = self._look_ahead(estimate)
            timings.predict = _ms(mark)
        timings.total = _ms(started)
        self._frame = self._build_frame(grid, estimate, sync, timings).model_dump(mode="json")
        return self._frame

    def _read_telemetry(self, grid: GridResult) -> Telemetry:
        net, channels = self._truth.net, self._model.channels
        if not grid.converged:
            return dead_telemetry(net, channels)
        return read_meters(net, channels, self.config.noise, self.rng, self._faults)

    def _check_sync(self, estimate: Estimate) -> tuple[Estimate, s.Sync | None]:
        """Test the estimate; if bad data is confirmed and removable, continue with the clean one."""
        if estimate.status != "ok":
            return estimate, None
        model, prob_false = self._model, self.config.chi2_prob_false
        check, confirmed, removed, after = check_sync(model, prob_false), False, [], None
        if check.drifting:
            confirmed, removed = confirm_and_clean(model, prob_false)
            if removed:
                estimate = model.read_estimate(estimate.iterations, estimate.observability)
                after = round(check_sync(model, prob_false, removed).chi2, 2)
        worst = np.argsort(-check.normalised)[:5]
        return estimate, s.Sync(
            status="drifting" if check.drifting else "in_sync",
            chi2=round(check.chi2, 2),
            chi2_threshold=round(check.threshold, 2),
            degrees_of_freedom=check.dof,
            worst_measurements=[s.MeasurementResidual(index=int(check.index[i]), label=model.label(check.index[i]),
                                                      normalized_residual=round(float(check.normalised[i]), 2))
                                for i in worst],
            bad_data_confirmed=confirmed,
            removed_measurements=[model.label(i) for i in removed],
            chi2_after_removal=after,
        )

    def _look_ahead(self, estimate: Estimate) -> s.LookAhead:
        horizon = self.config.lookahead_horizon_min
        base = {"horizon_min": horizon, "computed_tick": self.tick}
        net = self._model.solvable_net() if estimate.status == "ok" else None
        if net is None:
            return s.LookAhead(status="no_estimate", **base)
        ratio = self.profile.factor(self.minute + horizon) / self.profile.factor(self.minute)
        tie = self._model.plan.tie_schedule(net["total_load_mw"] * ratio)
        return s.LookAhead(**base, **look_ahead(net, Forecast(ratio, tie), self.config.checkpoint))

    # --- commands ------------------------------------------------------------------------------

    def _apply_commands(self) -> None:
        with self._lock:
            commands, self._queue = list(self._queue), deque()
        held = []
        for command in commands:
            if self.mode == "paused" and not isinstance(command, CONTROL_COMMANDS):
                held.append(command)
            else:
                self._apply(command)
                if isinstance(command, s.Resume):
                    for waiting in held:
                        self._apply(waiting)
                    held = []
                elif isinstance(command, s.Reset):
                    held = []                                   # they targeted the previous run
        with self._lock:
            self._queue.extendleft(reversed(held))

    def _apply(self, command: s.Command) -> None:
        if isinstance(command, (s.TripLine, s.RestoreLine)):
            self._truth.set_line(command.line, isinstance(command, s.RestoreLine))
        elif isinstance(command, (s.TripTie, s.RestoreTie)):
            self._truth.tie_in_service = isinstance(command, s.RestoreTie)
        elif isinstance(command, s.InjectBadMeasurement):
            self._faults.pop(command.index, None)
            if command.factor != 1.0:
                self._faults[command.index] = command.factor
        elif isinstance(command, s.SetSpeed):
            self.speed = command.x
        elif isinstance(command, s.Pause):
            self.mode = "paused"
        elif isinstance(command, s.Resume):
            self.mode = "live"
        elif isinstance(command, s.Reset):
            self._start(command.season)

    # --- frame ---------------------------------------------------------------------------------

    def _build_frame(self, grid: GridResult, estimate: Estimate, sync: s.Sync | None, timings: s.TimingsMs) -> s.Frame:
        return s.Frame(
            run_id=self.run_id,
            tick=self.tick,
            sim_time=f"{self.minute // 60:02d}:{self.minute % 60:02d}",
            season=self.config.season,
            mode=self.mode,
            speed=self.speed,
            speed_achieved=None if self._achieved is None else round(self._achieved, 2),
            pending_commands=len(self._queue),
            pf_status="converged" if grid.converged else "collapsed",
            line_loading_pct=series(grid.line_loading_pct, 2),
            line_in_service=self._truth.net.line.in_service.astype(bool).tolist(),
            bus_vm_pu_true=series(grid.bus_vm_pu, 4),
            total_load_mw=round(grid.served_mw, 2),
            shed_load_mw=round(grid.shed_mw, 2),
            unserved_load_mw=round(grid.unserved_mw, 2),
            hydro_mw=round(grid.hydro_mw, 2),
            tie_mw=round(grid.tie_mw, 2),
            tie_in_service=self._truth.tie_in_service,
            bus_vm_pu_est=series(estimate.vm_pu, 4),
            line_loading_pct_est=series(estimate.loading_pct, 2),
            se_status=estimate.status,
            se_iterations=estimate.iterations,
            se_error=self._se_error(grid, estimate),
            observability=s.Observability(n_measurements=estimate.observability.n_measurements,
                                          n_virtual=estimate.observability.n_virtual,
                                          n_states=estimate.observability.n_states),
            sync=sync,
            meter_faults=[s.MeterFault(index=i, label=self._model.label(i), factor=f)
                          for i, f in sorted(self._faults.items())],
            lookahead=self._lookahead,
            alerts=self._alerts(grid, estimate, sync),
            timings_ms=timings,
        )

    def _se_error(self, grid: GridResult, estimate: Estimate) -> s.SeError | None:
        """Evaluation only: the one place where the estimate is compared with the truth."""
        if estimate.status != "ok" or not grid.converged:
            return None
        net = self._truth.net
        metered = net.bus.name.isin(metered_substations()).to_numpy()
        touching = metered[net.line.from_bus.to_numpy()] | metered[net.line.to_bus.to_numpy()]
        vm = estimate.vm_pu - grid.bus_vm_pu
        loading = estimate.loading_pct - grid.line_loading_pct
        return s.SeError(vm_rmse_pu_all=_rmse(vm), vm_rmse_pu_unmetered=_rmse(vm[~metered]),
                         loading_rmse_pct_all=_rmse(loading), loading_rmse_pct_unmetered=_rmse(loading[~touching]))

    def _alerts(self, grid: GridResult, estimate: Estimate, sync: s.Sync | None) -> list[s.Alert]:
        alerts: list[s.Alert] = []

        def add(level: str, code: str, message: str, source: str = "grid") -> None:
            alerts.append(s.Alert(level=level, source=source, code=code, message=message))

        if estimate.status != "ok":
            add("warning", f"se_{estimate.status}", "The twin has no state estimate for this tick.", "twin")
        if sync is not None and sync.status == "drifting":
            detail = f"removed {', '.join(sync.removed_measurements)}" if sync.removed_measurements \
                else "no single bad measurement could be removed"
            add("warning", "drifting", f"Measurements do not fit the model (chi-square {sync.chi2:.0f} > "
                                       f"{sync.chi2_threshold:.0f}); {detail}.", "twin")
        if self._lookahead.computed_tick == self.tick and self._lookahead.risk == "insecure":
            add("warning", "lookahead_insecure", "The look-ahead found an insecure state within "
                                                 f"{self._lookahead.horizon_min} minutes.", "twin")
        if not grid.converged:
            add("critical", "voltage_collapse", "The corridor power flow has no solution (voltage collapse).")
            return alerts
        for line in np.flatnonzero(np.nan_to_num(grid.line_loading_pct) >= OVERLOAD_PCT):
            add("critical", "overload", f"Line {line} is loaded to {grid.line_loading_pct[line]:.0f}%.")
        if grid.unserved_mw > 0.5:
            add("critical", "load_islanded", f"{grid.unserved_mw:.0f} MW has no supply path.")
        low, high = voltage_limits()
        vm = grid.bus_vm_pu[~np.isnan(grid.bus_vm_pu)]
        if vm.min() < low or vm.max() > high:
            add("warning", "voltage_band", f"Voltage {vm.min():.3f}-{vm.max():.3f} pu is outside {low}-{high} pu.")
        if grid.hydro_mw > self._truth.plan.hydro_capacity_mw:
            add("warning", "hydro_capacity", f"Hydro output {grid.hydro_mw:.0f} MW is above the seasonal "
                                             f"capacity of {self._truth.plan.hydro_capacity_mw:.0f} MW.")
        return alerts


def _rmse(error: np.ndarray) -> float:
    error = error[~np.isnan(error)]
    return float(np.sqrt(np.mean(error**2))) if error.size else 0.0


def _ms(since: float) -> float:
    return round((time.perf_counter() - since) * 1000.0, 2)
