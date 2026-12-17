"""Wire format of the twin: frames going down, commands coming up.

``src/api/twinTypes.ts`` mirrors these models. ``test_twin.py`` compares the two, so a field
added here without the TypeScript counterpart fails the tests.
"""

from __future__ import annotations

from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator

N_BUSES = 39
N_LINES = 76
N_METERS = 60                           # analog channels, see measurements.meter_channels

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


class MeasurementResidual(BaseModel):
    index: int                          # 1000 and above: zero-injection constraint at a tap
    label: str
    normalized_residual: float          # in standard deviations


class Sync(BaseModel):
    status: Literal["in_sync", "drifting"]
    chi2: float
    chi2_threshold: float
    degrees_of_freedom: int
    worst_measurements: list[MeasurementResidual]
    bad_data_confirmed: bool            # pandapower's chi2_analysis agreed
    removed_measurements: list[str]     # taken out by remove_bad_data for this tick
    chi2_after_removal: Optional[float]


class MeterFault(BaseModel):
    index: int
    label: str
    factor: float


class Contingency(BaseModel):
    line: int
    p_cascade: float                    # GNN prediction
    verified_load_loss_mw: float        # AC cascade simulator
    outcome: Literal["secure", "islanding", "overload_cascade", "voltage_collapse"]


class LookAhead(BaseModel):
    status: Literal["waiting", "ok", "no_estimate", "model_unavailable"] = "waiting"
    horizon_min: int
    computed_tick: Optional[int] = None
    risk: Optional[Literal["secure", "insecure"]] = None
    forecast_collapse: bool = False
    forecast_max_loading_pct: Optional[float] = None
    top_contingencies: list[Contingency] = []
    p_cascade_by_line: Series = []


class ForkEvent(BaseModel):
    lines: list[int]
    tie_loss: bool


class RemedialActions(BaseModel):
    tie_delta_mw: float
    shed_mw: dict[str, float]
    open_lines: list[int]
    caps_off: list[str]


class Outcome(BaseModel):
    """P5's ``evaluate_outcome`` on the fork: AC cascade simulation of the event."""

    verified: bool
    total_lost_mw: float
    explicit_shed_mw: float
    ufls_mw: float
    cascade_loss_mw: float
    max_loading_pct: Optional[float]
    vm_min: Optional[float]
    vm_max: Optional[float]
    hydro_mw: Optional[float]


class Fork(BaseModel):
    fork_id: str
    run_id: int
    tick: int
    sim_time: str
    event: ForkEvent
    status: Literal["pending", "ready", "failed"]
    stage: Optional[str] = None
    verification_status: Optional[str] = None
    verified_nominal: Optional[bool] = None     # P5's own check, at the season's nominal peak
    verified_on_twin: Optional[bool] = None     # the same plan replayed on the estimated state
    apply_allowed: bool = False
    refusal: Optional[str] = None
    actions: Optional[RemedialActions] = None
    action_text: list[str] = []
    twin_before: Optional[Outcome] = None
    twin_after: Optional[Outcome] = None
    hydro_max_mw: Optional[float] = None
    advisory: Optional[str] = None


class GridSummary(BaseModel):
    tick: int
    sim_time: str
    pf_status: Literal["converged", "collapsed"]
    total_load_mw: float
    shed_load_mw: float
    unserved_load_mw: float
    hydro_mw: float
    tie_mw: float
    tie_in_service: bool
    max_loading_pct: Optional[float]
    vm_min: Optional[float]
    vm_max: Optional[float]
    open_lines: list[int]
    alerts: list[str]


class ApplyResult(BaseModel):
    fork_id: str
    tick: int
    status: Literal["applied", "refused"]
    reason: Optional[str] = None
    actions: Optional[RemedialActions] = None
    before: Optional[GridSummary] = None        # truth grid, tick before the actions
    after: Optional[GridSummary] = None         # truth grid, tick the actions took effect
    checks: dict[str, bool] = {}
    worked: Optional[bool] = None
    audit_id: Optional[str] = None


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
    sync: Optional[Sync]                # null when there is no estimate to check
    meter_faults: list[MeterFault]
    lookahead: LookAhead
    fork: Optional[Fork]                # the most recent fork
    last_apply: Optional[ApplyResult]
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


class TripTie(_Command):
    """Lose the state-grid tie at NELAMANGALA (needed to exercise the tie-loss mitigations)."""

    cmd: Literal["trip_tie"]


class RestoreTie(_Command):
    cmd: Literal["restore_tie"]


class InjectBadMeasurement(_Command):
    """Multiply one meter's reading by ``factor`` from the next tick on; 1 repairs the meter."""

    cmd: Literal["inject_bad_measurement"]
    index: int = Field(ge=0, lt=N_METERS)
    factor: float = Field(ge=-10, le=10)


class ForkCommand(_Command):
    """Plan for an event on a copy of the estimated state. The live twin is not touched."""

    cmd: Literal["fork"]
    lines: list[Annotated[int, Field(ge=0, lt=N_LINES)]] = Field(default=[], max_length=3)
    tie_loss: bool = False

    @model_validator(mode="after")
    def _has_event(self) -> "ForkCommand":
        if not self.lines and not self.tie_loss:
            raise ValueError("give at least one line or tie_loss=true")
        return self


class Apply(_Command):
    """Apply a fork's recommendation to the grid at the next tick, if it was verified."""

    cmd: Literal["apply"]
    fork_id: str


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
    Union[TripLine, RestoreLine, TripTie, RestoreTie, InjectBadMeasurement, ForkCommand, Apply, SetSpeed, Pause, Resume, Reset],
    Field(discriminator="cmd"),
]
command_adapter: TypeAdapter[Command] = TypeAdapter(Command)
