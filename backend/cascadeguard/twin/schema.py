"""Wire format of the twin: frames going down, commands coming up.

``src/api/twinTypes.ts`` mirrors these models. ``test_twin.py`` compares the two, so a field
added here without the TypeScript counterpart fails the tests.
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

N_BUSES = 39
N_LINES = 76

Season = Literal["monsoon", "post_monsoon", "summer"]
Series = list[Optional[float]]          # null = open line or bus without supply


# --- frames ------------------------------------------------------------------------------------

class Alert(BaseModel):
    level: Literal["info", "warning", "critical"]
    source: Literal["grid", "twin"]     # grid = simulated corridor, twin = the estimator's own view
    code: str
    message: str


class TimingsMs(BaseModel):
    pf: float = 0.0
    se: float = 0.0
    chi2: float = 0.0
    predict: float = 0.0
    total: float = 0.0


class Observability(BaseModel):
    n_measurements: int
    n_virtual: int
    n_states: int


class SeError(BaseModel):
    """Estimate minus truth. Uses ground truth, so it exists only for evaluation."""

    eval_only: Literal[True] = True
    vm_rmse_pu_all: float
    vm_rmse_pu_unmetered: float
    loading_rmse_pct_all: float
    loading_rmse_pct_unmetered: float   # lines that touch no metered substation


class Frame(BaseModel):
    type: Literal["frame"] = "frame"
    run_id: int                         # increases on reset, so clients can drop old history
    tick: int
    sim_time: str
    season: Season
    mode: Literal["live", "paused"]
    speed: float                        # requested ticks per second
    speed_achieved: Optional[float]     # measured; lower than ``speed`` when a tick takes too long
    pending_commands: int               # grid commands waiting for the next live tick
    pf_status: Literal["converged", "collapsed"]
    line_loading_pct: Series
    line_in_service: list[bool]
    bus_vm_pu_true: Series
    total_load_mw: float                # load actually served
    shed_load_mw: float
    unserved_load_mw: float
    hydro_mw: float
    tie_mw: float
    tie_in_service: bool
    bus_vm_pu_est: Series
    line_loading_pct_est: Series
    se_status: Literal["ok", "unobservable", "diverged"]
    se_iterations: Optional[int]
    se_error: Optional[SeError]
    observability: Observability
    alerts: list[Alert]
    timings_ms: TimingsMs


# --- commands ----------------------------------------------------------------------------------

class _Command(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TripLine(_Command):
    cmd: Literal["trip_line"]
    line: int = Field(ge=0, lt=N_LINES)


class RestoreLine(_Command):
    cmd: Literal["restore_line"]
    line: int = Field(ge=0, lt=N_LINES)


class SetSpeed(_Command):
    cmd: Literal["set_speed"]
    x: float = Field(ge=1, le=20)


class Pause(_Command):
    cmd: Literal["pause"]


class Resume(_Command):
    cmd: Literal["resume"]


class Reset(_Command):
    cmd: Literal["reset"]
    season: Season


Command = Annotated[
    Union[TripLine, RestoreLine, SetSpeed, Pause, Resume, Reset],
    Field(discriminator="cmd"),
]
command_adapter: TypeAdapter[Command] = TypeAdapter(Command)
