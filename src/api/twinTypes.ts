// src/api/twinTypes.ts
// Mirror of backend/cascadeguard/twin/schema.py. backend/tests/test_twin.py compares the two
// field by field, so change both together.

export type Season = "monsoon" | "post_monsoon" | "summer";

/** null = open line or bus without supply */
export type Series = (number | null)[];

export interface Alert {
  level: "info" | "warning" | "critical";
  source: "grid" | "twin";
  code: string;
  message: string;
}

export interface TimingsMs {
  pf: number;
  se: number;
  chi2: number;
  predict: number;
  total: number;
}

export interface Observability {
  n_measurements: number;
  n_virtual: number;
  n_states: number;
}

/** Estimate minus truth. Uses ground truth, so it exists only for evaluation. */
export interface SeError {
  eval_only: true;
  vm_rmse_pu_all: number;
  vm_rmse_pu_unmetered: number;
  loading_rmse_pct_all: number;
  loading_rmse_pct_unmetered: number;
}

export interface MeasurementResidual {
  index: number;
  label: string;
  normalized_residual: number;
}

export interface Sync {
  status: "in_sync" | "drifting";
  chi2: number;
  chi2_threshold: number;
  degrees_of_freedom: number;
  worst_measurements: MeasurementResidual[];
  bad_data_confirmed: boolean;
  removed_measurements: string[];
  chi2_after_removal: number | null;
}

export interface MeterFault {
  index: number;
  label: string;
  factor: number;
}

export interface Contingency {
  line: number;
  p_cascade: number;
  verified_load_loss_mw: number;
  outcome: "secure" | "islanding" | "overload_cascade" | "voltage_collapse";
}

export interface LookAhead {
  status: "waiting" | "ok" | "no_estimate" | "model_unavailable";
  horizon_min: number;
  computed_tick: number | null;
  risk: "secure" | "insecure" | null;
  forecast_collapse: boolean;
  forecast_max_loading_pct: number | null;
  top_contingencies: Contingency[];
  p_cascade_by_line: Series;
}

export interface Frame {
  type: "frame";
  run_id: number;
  tick: number;
  sim_time: string;
  season: Season;
  mode: "live" | "paused";
  speed: number;
  speed_achieved: number | null;
  pending_commands: number;
  pf_status: "converged" | "collapsed";
  line_loading_pct: Series;
  line_in_service: boolean[];
  bus_vm_pu_true: Series;
  total_load_mw: number;
  shed_load_mw: number;
  unserved_load_mw: number;
  hydro_mw: number;
  tie_mw: number;
  tie_in_service: boolean;
  bus_vm_pu_est: Series;
  line_loading_pct_est: Series;
  se_status: "ok" | "unobservable" | "diverged";
  se_iterations: number | null;
  se_error: SeError | null;
  observability: Observability;
  sync: Sync | null;
  meter_faults: MeterFault[];
  lookahead: LookAhead;
  alerts: Alert[];
  timings_ms: TimingsMs;
}

export interface TripLine {
  cmd: "trip_line";
  line: number;
}

export interface RestoreLine {
  cmd: "restore_line";
  line: number;
}

export interface TripTie {
  cmd: "trip_tie";
}

export interface RestoreTie {
  cmd: "restore_tie";
}

export interface InjectBadMeasurement {
  cmd: "inject_bad_measurement";
  index: number;
  factor: number;
}

export interface SetSpeed {
  cmd: "set_speed";
  x: number;
}

export interface Pause {
  cmd: "pause";
}

export interface Resume {
  cmd: "resume";
}

export interface Reset {
  cmd: "reset";
  season: Season;
}

export type Command = TripLine | RestoreLine | TripTie | RestoreTie | InjectBadMeasurement | SetSpeed | Pause | Resume | Reset;

/** Replies on the same socket; they are not frames. */
export interface AckMessage {
  type: "ack";
  cmd: Command["cmd"];
  applies: "next_tick";
}

export interface ErrorMessage {
  type: "error";
  detail: { msg: string; loc: (string | number)[] }[];
}

export type TwinMessage = Frame | AckMessage | ErrorMessage;
