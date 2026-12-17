# Digital twin of the corridor

**Simulation-driven twin · illustrative corridor (assumed parameters).** There is no real SCADA
feed: the "physical" grid is a second pandapower model of the same corridor. Everything below
describes that setup and nothing more.

The twin follows a simulated 361 km double-circuit 220 kV corridor (Sharavathi → Peenya, 38
sections, 76 lines, 39 buses) in near real time. It sees only meter readings from four metered
substations, estimates the full state from them, checks that the estimate still fits the
measurements, looks 30 minutes ahead for dangerous outages, and can try remedial actions on a
copy of itself before they are applied to the grid.

Code: `backend/cascadeguard/twin/` · tests: `backend/tests/test_twin.py` · experiments:
`backend/scripts/twin_experiments.py` · page: `/twin` (`src/pages/DigitalTwin.tsx`,
`src/components/twin/`, `src/hooks/useTwinStream.ts`, `src/api/twinTypes.ts`).

## Architecture

```
  browser /twin  <--- frames (JSON) ---+                    +--- commands (JSON) --- browser / POST
                                        |                    |
                              +---------+--------------------v-----------------------------+
                              | TwinHub (hub.py): one asyncio task, one CorridorTwin,      |
                              | latest frame fanned out to every WebSocket client          |
                              +---------+--------------------+-----------------------------+
                                        |                    | queue, drained at the start
                                        |                    v of each tick (single writer)
  +-------------------------------------+----------------------------------------------------+
  | CorridorTwin.step()  (engine.py)  -- runpp / estimate run in asyncio.to_thread            |
  |                                                                                           |
  |  PhysicalGrid "truth"            measurements.py              TwinModel "model"           |
  |  (physical.py)                   60 meters at the 4           (estimator.py)              |
  |  build_corridor_network()  --->  metered substations   --->   build_corridor_network()    |
  |  profile x demand script         V (1 %), P/Q (2 %),          WLS estimate, taps as       |
  |  AC power flow (runpp)           dropout, injected faults     zero-injection buses        |
  |        |                                                      observability check         |
  |        | eval only: se_error                                        |                     |
  |        +---------------------------------------------------->      v                     |
  |                                                    sync.py: chi-square + normalised       |
  |                                                    residuals; pandapower chi2_analysis /  |
  |                                                    remove_bad_data when it trips          |
  |                                                                     |                     |
  |                                                    lookahead.py (every 6 ticks): copy of  |
  |                                                    estimate x forecast -> adapters.py      |
  |                                                    net_to_snapshot -> GNN ranks N-1 ->     |
  |                                                    AC cascade simulator verifies top 3    |
  |                                                                     |                     |
  |  apply (verified only) <----------- forks.py: copy of estimate -> mitigation_request ->   |
  |  shed / tie / switching                         replay with evaluate_outcome              |
  +-------------------------------------------------------------------------------------------+
```

The `truth` and `model` nets are both built with `build_corridor_network()`. Only the engine
holds `truth`; the model receives nothing but a `Telemetry` object of plain values (readings,
declared accuracy, line and capacitor status). `test_twin_model_is_separated_from_the_truth_grid`
enforces this: no object of the truth grid is reachable from the model, the estimator module does
not import the engine or the physical grid, and overwriting the truth results after the meters
were read leaves a fresh estimate bit-identical.

## The loop

| Step | What happens | Code | Frame fields |
|---|---|---|---|
| sense | Loads follow a daily profile; the truth net is solved (AC); meters at metered substations are read with noise, dropout and any injected fault | `profile.py`, `physical.py`, `measurements.py` | `line_loading_pct`, `bus_vm_pu_true`, `total_load_mw`, `hydro_mw`, `tie_mw`, `pf_status` |
| estimate | Count and rank check for observability, then WLS state estimation on the model net, warm-started from the last tick | `estimator.py` | `bus_vm_pu_est`, `line_loading_pct_est`, `se_status`, `se_iterations`, `observability`, `se_error` (eval only) |
| check | Chi-square test and normalised residuals of every measurement; if it trips, pandapower's `chi2_analysis` confirms and `remove_bad_data` takes the bad meter out | `sync.py` | `sync` |
| predict | Every `lookahead_every` ticks: scale the estimated state to the forecast load at t + 30 min, rank all N-1 outages with the GNN, verify the top 3 with the AC cascade simulator | `lookahead.py`, `adapters.py` | `lookahead` |
| decide | `fork`: copy the estimated state, ask `mitigation_request` for a plan, replay it on the copy | `forks.py` | `fork` |
| act | `apply`: put a verified plan on the truth grid at the next tick, score the result there, write before/after to the audit log | `engine.py` | `last_apply`, `shed_load_mw` |

Time: one tick is one second of wall clock at 1x and `minutes_per_tick` (default 5) of grid
time. Speed is adjustable from 1x to 20x; `speed_achieved` reports what the machine manages
(see latency below). Runs are reproducible: one seeded RNG per run (`TwinConfig.seed`).

## Running it

Backend, from `backend/` with its virtual environment active:

```
uvicorn cascadeguard.api.main:app --port 8000
```

Frontend, from the repository root: `npm run dev`, then open `http://localhost:3000/twin`. Vite
proxies `/api` and `/ws` (with `ws: true`) to `CASCADEGUARD_API_TARGET` or `http://127.0.0.1:8000`.

- The twin starts when the first client connects and suspends 60 s after the last one leaves.
  The first frame takes several seconds (building both nets and loading the GNN checkpoint).
- Commands go over the same WebSocket or `POST /api/twin/command`; `GET /api/twin/state` returns
  the latest frame; `GET /api/twin/meters` lists the meters behind `inject_bad_measurement`.
- The Docker frontend (`nginx.conf`) has no `/ws` location, so the page cannot stream behind it.
  `nginx.conf` was outside the files this module may change; it needs a `location /ws` block
  with `proxy_http_version 1.1` and the `Upgrade`/`Connection` headers.

Tests and experiments, from `backend/`:

```
python -m pytest tests/test_twin.py
python scripts/twin_experiments.py               # all experiments; the look-ahead days are slow
python scripts/twin_experiments.py --only se_error bad_data
python scripts/twin_experiments.py --report      # the tables below, from the JSON files
```

## Frame

One JSON object per tick. `src/api/twinTypes.ts` mirrors the Pydantic models in `schema.py`;
`test_typescript_types_match_the_pydantic_schema` keeps the two identical. Series are 76 lines or
39 buses long, with `null` where a line is open or a bus has no supply.

| Field | Meaning |
|---|---|
| `type`, `run_id`, `tick`, `sim_time` ("HH:MM"), `season` | identity; `run_id` changes on reset |
| `mode` ("live" / "paused"), `speed`, `speed_achieved`, `pending_commands` | clock |
| `pf_status` ("converged" / "collapsed") | truth power flow; "collapsed" means no steady state (voltage collapse) |
| `line_loading_pct`[76], `line_in_service`[76], `bus_vm_pu_true`[39] | truth grid (the frontend labels these eval only) |
| `total_load_mw`, `shed_load_mw`, `unserved_load_mw`, `hydro_mw`, `tie_mw`, `tie_in_service` | truth dispatch |
| `bus_vm_pu_est`[39], `line_loading_pct_est`[76], `se_status` ("ok" / "unobservable" / "diverged"), `se_iterations` | the twin's estimate |
| `observability` {`n_measurements`, `n_virtual`, `n_states`} | measurement count this tick against the states to estimate |
| `se_error` {`eval_only`: true, `vm_rmse_pu_all`, `vm_rmse_pu_unmetered`, `loading_rmse_pct_all`, `loading_rmse_pct_unmetered`} | estimate vs truth; **evaluation only** |
| `sync` {`status` ("in_sync" / "drifting"), `chi2`, `chi2_threshold`, `degrees_of_freedom`, `worst_measurements`[{`index`, `label`, `normalized_residual`}], `bad_data_confirmed`, `removed_measurements`, `chi2_after_removal`} | null without an estimate |
| `meter_faults`[{`index`, `label`, `factor`}] | faults currently injected |
| `lookahead` {`status` ("waiting" / "ok" / "no_estimate" / "model_unavailable"), `horizon_min`, `computed_tick`, `risk` ("secure" / "insecure"), `forecast_collapse`, `forecast_max_loading_pct`, `top_contingencies`[{`line`, `p_cascade`, `verified_load_loss_mw`, `outcome`}], `p_cascade_by_line`[76]} | `risk` is insecure when the forecast has no power-flow solution, any line is forecast at 100 % or more, or any verified top-3 outage is not secure |
| `fork` | the most recent fork: `fork_id`, `event`, `status` ("pending" / "ready" / "failed"), `verified_nominal`, `verified_on_twin`, `apply_allowed`, `refusal`, `actions`, `action_text`, `twin_before`, `twin_after`, `hydro_max_mw`, `advisory` |
| `last_apply` | `status` ("applied" / "refused"), `reason`, `actions`, `before` and `after` grid summaries, `checks`, `worked`, `audit_id` |
| `alerts`[{`level`, `source` ("grid" / "twin"), `code`, `message`}] | codes: `overload`, `voltage_band`, `voltage_collapse`, `load_islanded`, `hydro_capacity`, `se_unobservable` / `se_diverged`, `drifting`, `lookahead_insecure` |
| `timings_ms` {`pf`, `se`, `chi2`, `predict`, `total`} | wall-clock time per stage of this tick |

## Commands

All are queued and applied at the start of the next tick, so the tick loop is the only writer to
either net. Clock commands and `fork` also take effect while paused; grid commands wait for the
next live tick.

| Command | Fields | Effect |
|---|---|---|
| `trip_line` / `restore_line` | `line` 0-75 | switch a line on the truth grid (the model receives line status as telemetry) |
| `trip_tie` / `restore_tie` | - | lose or restore the state-grid tie at Nelamangala (added to exercise tie-loss plans) |
| `inject_bad_measurement` | `index` 0-59, `factor` -10..10 | multiply one meter's reading from the next tick on; `factor` 1 repairs it |
| `fork` | `lines` (0-3 lines), `tie_loss` | plan for that event on a copy of the estimated state |
| `apply` | `fork_id` | apply that fork's plan to the truth grid, if allowed |
| `set_speed` | `x` 1-20 | ticks per second |
| `pause` / `resume` | - | |
| `reset` | `season` | new run, new `run_id`, forks cleared |

Invalid commands are answered with `{"type": "error", "detail": [...]}`; valid ones with
`{"type": "ack", "cmd": ..., "applies": "next_tick"}`.

## Design notes and deviations

- **Metering.** Four metered substations (Sharavathi, Shimoga, Nelamangala, Peenya) give 60 meters:
  4 voltages, 8 P/Q injections and 48 P/Q flows at both ends of every line touching them. The 34
  taps are zero-injection buses, each as two virtual measurements with sigma 0.001 MW: 68 in all,
  against 77 states (2 x 39 - 1). Sira KB Cross is an unmetered load bus. 35 of the 39 buses are
  unmetered, so the "unmetered" error columns differ little from "all".
- **Chi-square check.** The spec asked to run `chi2_analysis`. In pandapower 3.5.6,
  `chi2_analysis` and `remove_bad_data` pass `calculate_voltage_angles` into `estimate`'s
  `zero_injection` argument, so the tap constraints are silently dropped. The twin therefore
  computes the chi-square statistic and normalised residuals itself every tick, with the virtual
  rows written out explicitly; a test checks both against pandapower's own on the same
  measurements. When the statistic trips, pandapower's `chi2_analysis` is run to confirm and
  `remove_bad_data` to clean (`sync.bad_data_confirmed`, `removed_measurements`).
- **pandapower `res_bus_est` adds switched-out capacitor banks** to `q_mvar` (estimation/results.py
  ignores `in_service`). The twin subtracts all banks at a bus when reading estimated injections;
  before that fix every clean tick was falsely flagged as drifting.
- **Look-ahead.** The forecast scales the estimated loads by the ratio of the profile at t + 30 min
  to now; it knows nothing else about demand. The GNN checkpoint `data/models/root_gnn` is
  preferred when present (the general checkpoint gave low cascade probabilities at the stress
  levels tried); if no checkpoint exists, `lookahead.status` is `model_unavailable` and the twin
  keeps running. The checkpoint is loaded when the twin is built so the first tick does not stall.
- **Fork and apply.** `mitigation_request` takes only a season and an event, and plans for that
  season's nominal peak, not for the twin's state. The fork therefore replays P5's actions on its
  copy of the estimated state with P5's own `evaluate_outcome`. Apply is allowed only if P5
  verified the plan, the replay verifies it too, the plan has actions, the event is not already
  handled without them on the estimated state, and the fork is at most 12 ticks old. Otherwise the
  refusal reason is returned. Applied actions (shed, tie set-point, line switching, capacitor
  banks) act on the truth grid at the next tick; that frame is scored (power flow converges, no
  line at or above 100 %, voltages in band, hydro within its limit, no unserved load beyond the
  shed) and written to the audit log with the frame before.
- **Speed.** On the test machine a tick takes hundreds of milliseconds (see the latency table),
  so 20x is requested but not reached; `speed_achieved` reports the real rate.

## Experiments

Produced by `backend/scripts/twin_experiments.py` with fixed seeds; the JSON files are in
`backend/data/processed/twin/`. The tables are printed by `--report` and pasted unchanged. All
error figures use the simulated truth and are evaluation only.

### 1. State-estimation error vs noise and dropout

Noise level L sets sigma_PQ = L and sigma_V = L / 2 (relative to the reading), so 2 % is the
default meter accuracy. Each row pools the three seasons, one simulated day each at one tick per
hour (72 estimates per row); values are the mean of the per-run mean RMSE.

| Noise level | Dropout | Estimates ok | V RMSE all (pu) | V RMSE unmetered (pu) | Loading RMSE all (pp) | Loading RMSE unmetered (pp) |
|---|---|---|---|---|---|---|
| 1 % | 0 % | 72/72 | 0.00139 | 0.00139 | 0.047 | 0.048 |
| 1 % | 10 % | 72/72 | 0.00146 | 0.00146 | 0.047 | 0.048 |
| 1 % | 20 % | 72/72 | 0.00162 | 0.00161 | 0.059 | 0.059 |
| 2 % | 0 % | 72/72 | 0.00286 | 0.00286 | 0.116 | 0.119 |
| 2 % | 10 % | 72/72 | 0.00315 | 0.00314 | 0.100 | 0.101 |
| 2 % | 20 % | 72/72 | 0.00372 | 0.00372 | 0.117 | 0.118 |
| 5 % | 0 % | 72/72 | 0.00786 | 0.00786 | 0.247 | 0.250 |
| 5 % | 10 % | 72/72 | 0.00827 | 0.00827 | 0.280 | 0.283 |
| 5 % | 20 % | 72/72 | 0.00899 | 0.00899 | 0.294 | 0.297 |

_Source: `se_error.json`, commit 6abf5ae._

No run became unobservable or diverged, even at 20 % dropout. Loading errors are in percentage
points of each line's rating, and the corridor runs well below its ratings at these demands, so
they look small in absolute terms.

### 2. Bad data: detection and false alarms

Every one of the 60 meters was faulted once at x0.9 and once at x1.2, one at a time, each fault
followed by a clean tick (post-monsoon, seed 7, alpha 0.01). Because meter sigma is relative to
the reading, x0.9 is a 5 sigma error and x1.2 a 10 sigma error on most P/Q meters (10 and 20 sigma on
voltage meters); on small P/Q readings the absolute sigma floor makes them smaller.

| Faults | Detected (chi-square) | Faulty meter removed, of detected | A good meter also removed, of detected |
|---|---|---|---|
| all | 79/120 (65.8 %) | 79/79 (100.0 %) | 32/79 (40.5 %) |
| factor x0.9 | 21/60 (35.0 %) | 21/21 (100.0 %) | 10/21 (47.6 %) |
| factor x1.2 | 58/60 (96.7 %) | 58/58 (100.0 %) | 22/58 (37.9 %) |
| P flow | 33/48 (68.8 %) | 33/33 (100.0 %) | 10/33 (30.3 %) |
| P injection | 3/8 (37.5 %) | 3/3 (100.0 %) | 0/3 (0.0 %) |
| Q flow | 32/48 (66.7 %) | 32/32 (100.0 %) | 16/32 (50.0 %) |
| Q injection | 3/8 (37.5 %) | 3/3 (100.0 %) | 2/3 (66.7 %) |
| voltage | 8/8 (100.0 %) | 8/8 (100.0 %) | 4/8 (50.0 %) |

_Source: `bad_data.json`, commit 6abf5ae._

False alarms on clean runs (144 ticks of 5 min each, post-monsoon, seed 11):

| Test level (alpha) | Threshold | Clean ticks flagged | Confirmed by pandapower | Mean chi-square |
|---|---|---|---|---|
| 0.01 | 77.4 | 2/144 (1.4 %) | 2/144 (1.4 %) | 51.1 |
| 0.05 | 68.7 | 4/144 (2.8 %) | 4/144 (2.8 %) | 51.1 |

_Source: `false_alarms.json`, commit 6abf5ae._

Whenever a fault was detected, the faulted meter was among those removed, but in about 40 % of
detections `remove_bad_data` also removed a good meter.

### 3. Look-ahead lead time

Summer; extra demand the forecast does not know about ramps linearly from 1.0 at 08:00 to the
peak factor at 14:00; circuit A of section 0 (line 0) trips at the given time; look-ahead every
6 ticks (30 min) with a 30-minute horizon. Three flags are reported separately: "insecure" (the
look-ahead `risk`), "forecast overload" (a line forecast at 100 % or more, or no power-flow
solution), and "cascade outcome" (a verified top-3 outage ends in an overload cascade or voltage
collapse). Lead = first truth overload minus first flag; a negative lead means the flag came late.

| Day | Peak factor | Trip | First insecure flag | First forecast overload | First cascade outcome | Truth overload | Truth collapse | Lead (insecure / forecast / cascade), min |
|---|---|---|---|---|---|---|---|---|
| overload_1 | 1.95 | 09:00 | 09:05 | 13:35 | 13:35 | 13:35 | - | 270 / 0 / 0 |
| overload_2 | 2.05 | 10:00 | 10:05 | 13:05 | 13:05 | 13:05 | - | 180 / 0 / 0 |
| overload_3 | 2.15 | 11:00 | 11:05 | 13:05 | 12:35 | 12:45 | - | 100 / -20 / 10 |
| control_ramp | 1.6 | 10:00 | 10:05 | - | - | - | - | - / - / - |
| control_flat | 1.0 | 10:00 | 10:05 | - | - | - | - | - / - / - |

_Source: `lookahead.json`. The file's provenance reads commit 6abf5ae because the control days
were added last; the overload days were computed at f6c685a, which has the same twin code (6abf5ae
only added `--report`)._

What this shows, plainly:
- The "insecure" flag is raised 5 minutes after every trip, on the control days too. It is
  real (with one circuit of section 0 out, losing the other islands the hydro station), but it
  is topological: it does not anticipate the overload, so its "lead" is not a forecasting result.
- The forecast-overload flag gave no warning: it fired at the same tick as the truth overload on
  two days and 20 minutes late on the third. The forecast follows the profile only, so it misses
  demand growth beyond it, and it is refreshed only every 30 minutes.
- The verified cascade outcome came 10 minutes early on one day of three and at the same tick on
  the other two.
- Three overload days is a small sample; these are observations, not rates.

### 4. Tick latency

Default configuration (post-monsoon, look-ahead every 6 ticks), 120 ticks, single process.

| Stage | p50 (ms) | p95 (ms) | max (ms) |
|---|---|---|---|
| pf (all 120 ticks) | 43 | 99 | 189 |
| se (all 120 ticks) | 172 | 281 | 371 |
| chi2 (all 120 ticks) | 8 | 20 | 57 |
| predict (all 120 ticks) | 0 | 530 | 606 |
| total (all 120 ticks) | 276 | 857 | 1054 |
| predict (the 20 look-ahead ticks) | 420 | 593 | 606 |
| total (the 20 look-ahead ticks) | 709 | 974 | 1054 |
| total (the 100 other ticks) | 202 | 391 | 470 |

_Machine: Intel64 Family 6 Model 186 Stepping 2, GenuineIntel, Python 3.10.0._ _Source: `latency.json`, commit 6abf5ae._

Wall-clock numbers depend on the machine and its load; they vary between runs. A tick in which
bad data is confirmed and removed costs more than these clean-run figures (pandapower's
`chi2_analysis` and `remove_bad_data` run estimation again).

### 5. Exploratory: hidden load at a tap

**Exploratory.** A hidden (unmetered) load at power factor 0.95 was added at one tap of the truth
grid; the 34 taps were ranked by the largest normalised residual on their zero-injection
measurements (rank 1 = most suspicious). Post-monsoon, seed 31, 3 ticks per case. The 0 MW rows
are the same tap without hidden load.

| Tap | Hidden load (MW) | Rank per tick (of 34 taps) | In top 3 |
|---|---|---|---|
| TAP_50 | 0 | 22, 6, 10 | 0/3 (0.0 %) |
| TAP_50 | 2 | 5, 5, 9 | 0/3 (0.0 %) |
| TAP_50 | 5 | 6, 1, 6 | 1/3 (33.3 %) |
| TAP_50 | 10 | 6, 10, 6 | 0/3 (0.0 %) |
| TAP_150 | 0 | 11, 26, 8 | 0/3 (0.0 %) |
| TAP_150 | 2 | 17, 9, 20 | 0/3 (0.0 %) |
| TAP_150 | 5 | 26, 16, 26 | 0/3 (0.0 %) |
| TAP_150 | 10 | 22, 26, 26 | 0/3 (0.0 %) |
| TAP_250 | 0 | 34, 34, 34 | 0/3 (0.0 %) |
| TAP_250 | 2 | 34, 34, 34 | 0/3 (0.0 %) |
| TAP_250 | 5 | 34, 34, 34 | 0/3 (0.0 %) |
| TAP_250 | 10 | 34, 34, 34 | 0/3 (0.0 %) |
| TAP_340 | 0 | 24, 24, 24 | 0/3 (0.0 %) |
| TAP_340 | 2 | 12, 13, 3 | 1/3 (33.3 %) |
| TAP_340 | 5 | 3, 3, 3 | 3/3 (100.0 %) |
| TAP_340 | 10 | 3, 2, 3 | 3/3 (100.0 %) |

_Source: `theft_exploratory.json`, commit 6abf5ae._

Only TAP_340, between two metered substations (Nelamangala and Peenya), ranked in the top 3
consistently, at 5 MW and above. TAP_150 and TAP_250 lie on the stretch that contains the
unmetered Sira KB Cross load bus, whose estimated load can absorb a hidden load anywhere on that
stretch; there the hidden load was not located at all. Twelve cases of three ticks each are not
enough to state a detection rate.

## Limitations

- **Simulation-driven.** No real SCADA or PMU data. The "measurements" are a second pandapower
  model plus Gaussian noise, dropout and injected faults. Real telemetry has time skew,
  quantisation, stale values and topology errors that are not modelled.
- **Assumed corridor parameters.** The corridor, its ratings, the metered substations and the
  capacitor banks come from the project's illustrative network (`build_corridor_network()`), not
  from a utility data set.
- **Quasi-steady state.** Every tick is an independent AC power flow. There are no dynamics, no
  protection relays (an overloaded line stays in service until someone trips it), no frequency
  response and no time-domain cascade; "collapse" means the power flow has no solution.
- **Synthetic load profile.** The daily curve comes from `meter_readings.parquet`, which is itself
  generated data covering 2025-01-01 to 2025-03-01. No season has 14 days of data in its months,
  so all three seasons use the same all-data curve; seasons differ only in their load scale and
  dispatch.
- **Forecast.** The look-ahead forecast is the profile ratio applied to the current estimate;
  there is no load-forecasting model.
- **Mitigation planner.** P5 plans for each season's nominal peak. The twin only replays and
  filters its plans; it does not re-plan for the estimated state, so at many hours no plan can be
  applied.
- **Small experiments.** The look-ahead and theft experiments are few scripted cases. They show
  behaviour, not statistics.
- **Python version.** Developed and tested on Python 3.10 (the backend's existing `ApiTests` need
  3.11 or newer for `TestCase.enterContext` and fail there before and after this module); CI uses 3.12.
