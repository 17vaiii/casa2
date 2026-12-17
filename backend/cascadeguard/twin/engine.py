"""``CorridorTwin``: owns the truth grid and advances everything one tick at a time.

``step()`` is synchronous and single-threaded. Commands are only queued by ``enqueue()`` and are
applied at the start of the next ``step()``, so nothing else ever writes to the pandapower nets.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, replace
import threading
import time
from typing import Any

import numpy as np

from cascadeguard.twin import schema as s
from cascadeguard.twin.network import voltage_limits
from cascadeguard.twin.physical import GridResult, PhysicalGrid
from cascadeguard.twin.profile import MINUTES_PER_DAY, daily_profile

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
        self._start(self.config.season)

    def _start(self, season: str) -> None:
        self.config = replace(self.config, season=season)
        self.run_id += 1
        self.tick = 0
        self.rng = np.random.default_rng(self.config.seed)
        self.profile = daily_profile(season)
        self._truth = PhysicalGrid(season, self.config.load_multiplier)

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
        self._apply_commands()
        if self.mode == "paused" and self._frame is not None and self._frame["run_id"] == self.run_id:
            self._frame = {**self._frame, "mode": self.mode, "speed": self.speed,
                           "pending_commands": len(self._queue)}
            return self._frame
        self.tick += 1
        timings = s.TimingsMs()
        grid = self._truth.advance(self.profile.factor(self.minute))
        timings.pf = _ms(started)
        timings.total = _ms(started)
        self._frame = self._build_frame(grid, timings).model_dump(mode="json")
        return self._frame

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
        elif isinstance(command, s.SetSpeed):
            self.speed = command.x
        elif isinstance(command, s.Pause):
            self.mode = "paused"
        elif isinstance(command, s.Resume):
            self.mode = "live"
        elif isinstance(command, s.Reset):
            self._start(command.season)

    # --- frame ---------------------------------------------------------------------------------

    def _build_frame(self, grid: GridResult, timings: s.TimingsMs) -> s.Frame:
        return s.Frame(
            run_id=self.run_id,
            tick=self.tick,
            sim_time=f"{self.minute // 60:02d}:{self.minute % 60:02d}",
            season=self.config.season,
            mode=self.mode,
            speed=self.speed,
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
            alerts=self._alerts(grid),
            timings_ms=timings,
        )

    def _alerts(self, grid: GridResult) -> list[s.Alert]:
        alerts: list[s.Alert] = []

        def add(level: str, code: str, message: str) -> None:
            alerts.append(s.Alert(level=level, source="grid", code=code, message=message))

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


def _ms(since: float) -> float:
    return round((time.perf_counter() - since) * 1000.0, 2)
