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

export type Command = TripLine | RestoreLine | SetSpeed | Pause | Resume | Reset;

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
