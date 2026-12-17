"""Tests for the digital twin (``cascadeguard.twin``)."""

from __future__ import annotations

import ast
import gc
import inspect
from pathlib import Path
import re
import types
import typing

from fastapi.testclient import TestClient
import numpy as np
from pandapower.estimation import StateEstimation, chi2_analysis
import pandas as pd
from pydantic import BaseModel, ValidationError
import pytest

from cascadeguard.api import audit
from cascadeguard.api.main import app
from cascadeguard.cascade_ml.graph_builder import build_graph
from cascadeguard.data.scenario_generator import grid_snapshot
from cascadeguard.sim.cascade_engine import simulate_cascade
from cascadeguard.twin import api as twin_api
from cascadeguard.twin import estimator, schema
from cascadeguard.twin.adapters import net_to_snapshot
from cascadeguard.twin.engine import CorridorTwin, ForkFinished, TwinConfig
from cascadeguard.twin.estimator import VIRTUAL_INDEX, TwinModel
from cascadeguard.twin.hub import TwinHub
from cascadeguard.twin.measurements import NoiseModel, Telemetry, read_meters
from cascadeguard.twin.physical import PhysicalGrid
from cascadeguard.twin.profile import SYNTHETIC_HOURLY, daily_profile
from cascadeguard.twin.sync import check_sync

TWIN_TYPES = Path(__file__).resolve().parents[2] / "src" / "api" / "twinTypes.ts"


@pytest.fixture(autouse=True)
def _separate_audit_db(tmp_path, monkeypatch):
    """Keep the tracked audit database out of the tests."""
    monkeypatch.setattr(audit, "DEFAULT_DB", tmp_path / "audit.sqlite3")


def run(twin: CorridorTwin, ticks: int) -> list[dict]:
    return [twin.step() for _ in range(ticks)]


# --- phase 1: live shadow ----------------------------------------------------------------------

def test_profile_is_peak_normalised_periodic_and_falls_back_when_data_is_missing(tmp_path):
    profile = daily_profile("post_monsoon")
    assert len(profile.hourly) == 24 and max(profile.hourly) == pytest.approx(1.0)
    assert "meter_readings.parquet" in profile.source
    assert profile.factor(24 * 60 + 90) == pytest.approx(profile.factor(90))
    assert profile.factor(90) == pytest.approx((profile.hourly[1] + profile.hourly[2]) / 2)
    fallback = daily_profile("summer", tmp_path / "missing.parquet")
    assert fallback.hourly == SYNTHETIC_HOURLY and "synthetic" in fallback.source


def test_loads_follow_the_profile_without_compounding():
    twin = CorridorTwin(TwinConfig(season="summer", minutes_per_tick=60))
    frames = run(twin, 25)                                   # a full day plus one tick
    peak = 360.0 * 1.15                                      # YAML loads x summer load scale
    for frame in frames:
        hour, minute = map(int, frame["sim_time"].split(":"))
        expected = peak * twin.profile.factor(hour * 60 + minute)
        assert frame["total_load_mw"] == pytest.approx(expected, abs=0.01)
    assert frames[24]["total_load_mw"] == frames[0]["total_load_mw"]


def test_tripping_a_line_opens_it_on_the_next_tick_and_loads_the_parallel_circuit():
    twin = CorridorTwin()
    before = twin.step()
    twin.enqueue({"cmd": "trip_line", "line": 0})
    assert twin.snapshot()["line_in_service"][0] is True     # queued, not applied yet
    after = twin.step()
    assert after["line_in_service"][0] is False
    assert after["line_loading_pct"][0] is None
    assert after["line_loading_pct"][1] > 1.5 * before["line_loading_pct"][1]
    twin.enqueue({"cmd": "restore_line", "line": 0})
    assert twin.step()["line_in_service"][0] is True


def test_losing_both_circuits_reports_unserved_load_instead_of_crashing():
    twin = CorridorTwin()
    twin.step()
    for line in (40, 41):
        twin.enqueue({"cmd": "trip_line", "line": line})
    frame = twin.step()
    assert frame["unserved_load_mw"] > 0
    assert frame["bus_vm_pu_true"][-1] is None
    assert "load_islanded" in {a["code"] for a in frame["alerts"]}


def test_voltage_collapse_is_reported_and_the_loop_survives():
    twin = CorridorTwin(TwinConfig(load_multiplier=4.0))
    frame = twin.step()
    assert frame["pf_status"] == "collapsed" and frame["total_load_mw"] == 0.0
    assert twin.step()["tick"] == 2


def test_pause_holds_grid_commands_until_resume():
    twin = CorridorTwin()
    live = twin.step()
    twin.enqueue({"cmd": "pause"})
    twin.enqueue({"cmd": "trip_line", "line": 3})
    paused = twin.step()
    assert (paused["mode"], paused["tick"], paused["pending_commands"]) == ("paused", live["tick"], 1)
    assert paused["line_in_service"][3] is True
    twin.enqueue({"cmd": "resume"})
    resumed = twin.step()
    assert (resumed["mode"], resumed["tick"]) == ("live", live["tick"] + 1)
    assert resumed["line_in_service"][3] is False


def test_reset_and_seed_make_runs_reproducible():
    def strip(frames):
        return [{k: v for k, v in f.items() if k not in ("timings_ms", "run_id", "speed_achieved")} for f in frames]

    twin = CorridorTwin()
    first = strip(run(twin, 3))
    twin.enqueue({"cmd": "trip_line", "line": 5})
    twin.step()
    twin.enqueue({"cmd": "reset", "season": "post_monsoon"})
    assert strip(run(twin, 3)) == first
    assert strip(run(CorridorTwin(), 3)) == first


@pytest.mark.parametrize("bad", [
    {"cmd": "trip_line", "line": 76}, {"cmd": "trip_line"}, {"cmd": "set_speed", "x": 21},
    {"cmd": "reset", "season": "winter"}, {"cmd": "unknown"}, {"cmd": "pause", "extra": 1},
])
def test_invalid_commands_are_rejected(bad):
    with pytest.raises(ValidationError):
        schema.command_adapter.validate_python(bad)


# --- phase 2: state-estimating twin ------------------------------------------------------------

def _reachable(root: object) -> set[int]:
    """Ids of every object reachable from ``root``, not following code or modules."""
    seen, stack = set(), [root]
    while stack:
        item = stack.pop()
        if id(item) in seen or isinstance(item, (type, types.ModuleType, types.FunctionType)):
            continue
        seen.add(id(item))
        stack.extend(gc.get_referents(item))
    return seen


def test_twin_model_is_separated_from_the_truth_grid():
    twin = CorridorTwin()
    twin.step()
    truth = twin._truth.net
    truth_objects = {id(truth), id(twin._truth)} | {id(truth[t]) for t in ("bus", "line", "load", "res_bus", "res_line")}
    assert truth_objects <= _reachable(twin._truth)              # the walk does find them from the truth side
    assert not truth_objects & _reachable(twin._model)

    # The estimator module cannot even name the truth grid ...
    imports = [ast.unparse(n) for n in ast.walk(ast.parse(inspect.getsource(estimator)))
               if isinstance(n, (ast.Import, ast.ImportFrom))]
    assert not any("physical" in line or "engine" in line for line in imports)
    assert list(inspect.signature(TwinModel.estimate).parameters) == ["self", "telemetry"]

    # ... and wrecking the truth results after the meters were read changes nothing.
    telemetry = read_meters(truth, twin._model.channels, NoiseModel(), np.random.default_rng(0))
    assert all(isinstance(v, (tuple, float, bool)) for v in vars(telemetry).values())
    clean = TwinModel("post_monsoon").estimate(telemetry)
    truth.res_bus[:] = -99.0
    truth.res_line[:] = -99.0
    again = TwinModel("post_monsoon").estimate(telemetry)
    np.testing.assert_array_equal(clean.vm_pu, again.vm_pu)
    np.testing.assert_array_equal(clean.loading_pct, again.loading_pct)


def test_meters_exist_only_at_metered_substations():
    model = TwinModel("post_monsoon")
    names = model.net.bus.name
    metered = {"SHARAVATHI", "SHIMOGA", "NELAMANGALA", "PEENYA"}
    for c in model.channels:
        ends = [c.element] if c.element_type == "bus" else model.net.line.loc[c.element, ["from_bus", "to_bus"]]
        assert metered & {names[b] for b in ends}, c.label
    assert len(model.taps) == 34
    assert not any("SIRA" in c.label for c in model.channels)


@pytest.mark.parametrize("trips", [[], [0], [23, 40]])
def test_exact_measurements_recover_the_true_state(trips):
    twin = CorridorTwin(TwinConfig(noise=NoiseModel(scale=0.0)))
    for line in trips:
        twin.enqueue({"cmd": "trip_line", "line": line})
    frame = twin.step()
    assert frame["se_status"] == "ok" and frame["se_iterations"] > 0
    error = frame["se_error"]
    assert error["eval_only"] is True
    assert max(v for k, v in error.items() if k != "eval_only") < 1e-5
    assert frame["bus_vm_pu_est"] == pytest.approx(frame["bus_vm_pu_true"], abs=1e-4)


def test_noisy_measurements_give_a_finite_error_that_grows_with_noise():
    def mean_error(scale: float) -> dict[str, float]:
        frames = run(CorridorTwin(TwinConfig(noise=NoiseModel(scale=scale))), 6)
        assert all(f["se_status"] == "ok" for f in frames)
        keys = [k for k in frames[0]["se_error"] if k != "eval_only"]
        return {k: float(np.mean([f["se_error"][k] for f in frames])) for k in keys}

    small, large = mean_error(0.2), mean_error(2.0)
    for key in small:
        assert 0.0 < small[key] < large[key] < np.inf, key


def test_supply_loss_still_estimates_the_energised_part():
    twin = CorridorTwin(TwinConfig(noise=NoiseModel(scale=0.0)))
    for line in (40, 41):
        twin.enqueue({"cmd": "trip_line", "line": line})
    frame = twin.step()
    dead = [v is None for v in frame["bus_vm_pu_true"]]
    assert any(dead) and [v is None for v in frame["bus_vm_pu_est"]] == dead
    twin.enqueue({"cmd": "restore_line", "line": 40})        # the estimate recovers with the supply
    restored = run(twin, 2)
    assert all(f["se_status"] == "ok" and None not in f["bus_vm_pu_est"] for f in restored)
    assert restored[1]["se_iterations"] < restored[0]["se_iterations"]


def test_unobservable_state_is_reported_and_the_loop_keeps_running():
    twin = CorridorTwin(TwinConfig(noise=NoiseModel(dropout=1.0)))
    frames = run(twin, 2)
    for frame in frames:
        assert frame["se_status"] == "unobservable"
        assert frame["se_iterations"] is None and frame["se_error"] is None
        assert set(frame["bus_vm_pu_est"]) == {None}
        assert frame["observability"]["n_measurements"] == 0
        assert "se_unobservable" in {a["code"] for a in frame["alerts"]}
    assert frames[1]["tick"] == 2


def test_rank_check_catches_what_counting_misses():
    """Without voltage meters there are still more measurements than states."""
    grid, model = PhysicalGrid("post_monsoon"), TwinModel("post_monsoon")
    grid.advance(1.0)
    full = read_meters(grid.net, model.channels, NoiseModel(), np.random.default_rng(0))
    blind = tuple(float("nan") if c.kind == "v" else v for c, v in zip(model.channels, full.values))
    result = model.estimate(Telemetry(**{**vars(full), "values": blind}))
    obs = result.observability
    assert obs.n_measurements + obs.n_virtual > obs.n_states
    assert result.status == "unobservable"


def test_voltage_collapse_leaves_the_twin_unobservable_not_crashed():
    frame = CorridorTwin(TwinConfig(load_multiplier=4.0)).step()
    assert frame["pf_status"] == "collapsed" and frame["se_status"] == "unobservable"


# --- phase 3: predictive twin -------------------------------------------------------------------

def _estimated_model(seed: int, faults: dict[int, float] | None = None, caps_in: bool = False) -> TwinModel:
    grid, model = PhysicalGrid("summer"), TwinModel("summer")
    grid.net.shunt["in_service"] = caps_in
    grid.set_line(5, False)
    grid.advance(0.9)
    telemetry = read_meters(grid.net, model.channels, NoiseModel(), np.random.default_rng(seed), faults)
    assert model.estimate(telemetry).status == "ok"
    return model


@pytest.mark.parametrize("faults, caps_in", [(None, False), (None, True), ({20: 1.4}, False)])
def test_sync_statistics_match_pandapower(faults, caps_in):
    model = _estimated_model(3, faults, caps_in)
    check = check_sync(model, 0.05)
    net = model.net
    net.measurement = pd.concat([net.measurement, model.virtual_rows])
    solver = StateEstimation(net, 1e-6, 25)
    with pd.option_context("mode.chained_assignment", None):
        flagged = solver.perform_chi2_test(None, None, True, 0.05)
        assert chi2_analysis(net, chi2_prob_false=0.05) == flagged
    r, weight = solver.solver.r.ravel(), np.diag(solver.solver.R_inv)
    # pandapower keeps the residual of the iterate before the last update, hence the tolerance.
    assert check.chi2 == pytest.approx(float(np.sum(r**2 * weight)), rel=1e-2)
    assert check.drifting == flagged == bool(faults)

    # Normalised residuals, for the meters where an error could show at all.
    h = solver.solver.H
    covariance = np.diag(1.0 / weight - np.einsum("ij,jk,ik->i", h, np.linalg.inv(solver.solver.Gm), h))
    variance = np.diag(covariance) if covariance.ndim == 2 else covariance
    theirs = dict(zip(solver.solver.pp_meas_indices, np.abs(r) / np.sqrt(np.abs(variance))))
    visible = {i: v * w for i, v, w in zip(solver.solver.pp_meas_indices, variance, weight)}
    ours = dict(zip(check.index, check.normalised))
    compared = [i for i in ours if i < VIRTUAL_INDEX and visible[i] > 1e-3]
    assert len(compared) > 40
    for i in compared:
        assert ours[i] == pytest.approx(theirs[i], rel=0.02, abs=0.01)


def test_injected_fault_is_flagged_removed_and_repaired():
    twin = CorridorTwin(TwinConfig(lookahead_every=1000))
    assert twin.step()["sync"]["status"] == "in_sync"
    twin.enqueue({"cmd": "inject_bad_measurement", "index": 12, "factor": 1.5})
    frame = twin.step()
    sync, label = frame["sync"], twin._model.label(12)
    assert frame["meter_faults"] == [{"index": 12, "label": label, "factor": 1.5}]
    assert sync["status"] == "drifting" and sync["chi2"] > sync["chi2_threshold"]
    assert sync["bad_data_confirmed"] and sync["worst_measurements"][0]["index"] == 12
    assert label in sync["removed_measurements"]
    assert sync["chi2_after_removal"] < sync["chi2"]
    assert "drifting" in {a["code"] for a in frame["alerts"]}
    twin.enqueue({"cmd": "inject_bad_measurement", "index": 12, "factor": 1})
    repaired = twin.step()
    assert repaired["meter_faults"] == [] and repaired["sync"]["status"] == "in_sync"


def test_estimated_state_can_be_solved_again_including_the_unmetered_load():
    twin = CorridorTwin(TwinConfig(season="summer", noise=NoiseModel(scale=0.0), lookahead_every=1000))
    frame = twin.step()
    net = twin._model.solvable_net()
    sira = net.load.p_mw[net.load.bus == net["name_to_idx"]["SIRA_KBCROSS"]].item()
    assert sira > 0
    assert net["total_load_mw"] == pytest.approx(frame["total_load_mw"], abs=0.05)
    assert net.res_line.loading_percent.to_numpy() == pytest.approx(np.array(frame["line_loading_pct"]), abs=0.05)
    assert net is not twin._model.net


def test_adapter_produces_the_snapshot_format_of_the_training_data():
    grid = PhysicalGrid("post_monsoon")
    grid.advance(1.0)
    expected = grid_snapshot(grid.net)                       # solves again, from a flat start
    ours = net_to_snapshot(grid.net)
    assert set(expected) <= set(ours)
    for key, value in expected.items():
        assert ours[key] == (value if isinstance(value[0], str) else pytest.approx(value, abs=1e-6)), key

    grid.set_line(4, False)
    grid.advance(1.0)
    graph = build_graph(net_to_snapshot(grid.net, [9]), include_targets=False)
    assert graph.x.shape == (39, 4) and graph.edge_attr.shape == (152, 4)
    assert np.flatnonzero(graph.line_features[:, 3].numpy()).tolist() == [4, 9]
    assert bool(np.isfinite(graph.edge_attr.numpy()).all())


def test_lookahead_runs_on_its_cadence_and_verifies_the_top_three():
    twin = CorridorTwin(TwinConfig(load_multiplier=1.9, lookahead_every=3, start_minute=12 * 60))
    twin.enqueue({"cmd": "trip_tie"})                       # all demand now flows down the corridor
    frames = run(twin, 4)
    assert frames[0]["tie_in_service"] is False and frames[0]["tie_mw"] == 0.0
    assert [f["lookahead"]["computed_tick"] for f in frames] == [1, 1, 1, 4]
    assert [f["timings_ms"]["predict"] > 0 for f in frames] == [True, False, False, True]
    ahead = frames[0]["lookahead"]
    assert ahead["status"] == "ok" and ahead["horizon_min"] == 30
    assert len(ahead["top_contingencies"]) == 3 and len(ahead["p_cascade_by_line"]) == 76
    for item in ahead["top_contingencies"]:
        assert 0.0 <= item["p_cascade"] <= 1.0
        assert ahead["p_cascade_by_line"][item["line"]] == item["p_cascade"]
    # At this demand the loss of a circuit near Sharavathi overloads the other one.
    direct = simulate_cascade(twin._truth.net, [0])
    assert direct.total_lines_tripped > 1
    assert ahead["risk"] == "insecure"
    assert "overload_cascade" in {c["outcome"] for c in ahead["top_contingencies"]}


def test_lookahead_is_skipped_without_a_checkpoint(tmp_path):
    frame = CorridorTwin(TwinConfig(checkpoint=tmp_path / "missing.pt")).step()
    assert frame["lookahead"]["status"] == "model_unavailable"
    assert frame["lookahead"]["risk"] is None and frame["se_status"] == "ok"


def test_demand_script_and_hidden_load_reach_the_grid_only():
    plain = CorridorTwin(TwinConfig(lookahead_every=1000))
    scripted = CorridorTwin(TwinConfig(lookahead_every=1000, demand_script=((0, 1.0), (6 * 60 + 5, 1.2), (24 * 60, 1.2))))
    a, b = plain.step(), scripted.step()
    assert b["total_load_mw"] == pytest.approx(1.2 * a["total_load_mw"], abs=0.02)      # frames round to 0.01
    tap = plain._truth.net.bus.index[plain._truth.net.bus.name == "TAP_150"][0]
    plain._truth.hidden_mw[tap] = 5.0
    frame = plain.step()
    row = plain._truth.net.load.index[plain._truth.net.load.name == f"hidden@{tap}"]
    assert plain._truth.net.load.p_mw[row].item() == 5.0
    assert frame["total_load_mw"] > plain._truth.demand_mw(plain.profile.factor(plain.minute)) + 4.9
    assert not any(str(n).startswith("hidden") for n in plain._model.net.load.name)


# --- phase 4: closed loop ----------------------------------------------------------------------

def _tie_lost_at_peak(**config) -> CorridorTwin:
    """Summer, 14:00, state-grid tie lost: hydro must carry everything, above its limits."""
    twin = CorridorTwin(TwinConfig(season="summer", start_minute=13 * 60 + 50, lookahead_every=1000, **config))
    twin.step()
    twin.enqueue({"cmd": "trip_tie"})
    frame = twin.step()
    assert frame["tie_in_service"] is False and "hydro_capacity" in {a["code"] for a in frame["alerts"]}
    return twin


def _fork(twin: CorridorTwin, **event) -> dict:
    twin.enqueue({"cmd": "fork", **event})
    assert twin.step()["fork"]["status"] == "pending"
    twin.run_fork_jobs()
    fork = twin.step()["fork"]
    assert fork["status"] == "ready", fork
    return fork


def _strip(frame: dict) -> dict:
    return {k: v for k, v in frame.items() if k not in ("fork", "timings_ms", "speed_achieved")}


def test_fork_leaves_the_live_twin_untouched():
    plain, forked = _tie_lost_at_peak(), _tie_lost_at_peak()
    forked.enqueue({"cmd": "fork", "lines": [], "tie_loss": True})
    plain.enqueue({"cmd": "pause"})
    plain.enqueue({"cmd": "resume"})                             # same number of queue drains, no fork
    assert _strip(forked.step()) == _strip(plain.step())
    tables = ("line", "load", "sgen", "shunt", "res_bus", "res_line", "res_bus_est", "res_line_est", "measurement")
    snapshot = {name: forked._model.net[name].copy() for name in tables}
    truth = {name: forked._truth.net[name].copy() for name in ("line", "load", "sgen", "shunt", "res_bus", "res_line")}
    for job in forked.take_fork_jobs():
        result = job.run()
        assert result["status"] == "ready"
        for name, table in snapshot.items():
            pd.testing.assert_frame_equal(forked._model.net[name], table, check_dtype=False)
        for name, table in truth.items():
            pd.testing.assert_frame_equal(forked._truth.net[name], table, check_dtype=False)
        forked.enqueue(ForkFinished(result))
    for _ in range(3):
        assert _strip(forked.step()) == _strip(plain.step())


def test_verified_recommendation_is_applied_to_the_grid_and_audited():
    twin = _tie_lost_at_peak()
    fork = _fork(twin, tie_loss=True)
    assert fork["verified_nominal"] and fork["verified_on_twin"] and fork["apply_allowed"]
    assert fork["twin_before"]["verified"] is False and fork["twin_after"]["verified"] is True
    shed = fork["actions"]["shed_mw"]
    assert shed and fork["refusal"] is None
    before = twin.snapshot()
    twin.enqueue({"cmd": "apply", "fork_id": fork["fork_id"]})
    after = twin.step()
    result = after["last_apply"]
    assert result["status"] == "applied" and result["tick"] == after["tick"]
    assert after["shed_load_mw"] == pytest.approx(sum(shed.values()), abs=0.5)
    assert after["hydro_mw"] < before["hydro_mw"] - 0.9 * sum(shed.values())
    assert result["checks"]["hydro_within_limit"] and result["worked"] is True
    assert result["before"]["hydro_mw"] == before["hydro_mw"] and result["after"]["hydro_mw"] == after["hydro_mw"]
    saved = audit.get_audit(result["audit_id"])
    assert saved["recommendation"]["kind"] == "twin_apply" and saved["recommendation"]["before"]["tick"] == before["tick"]
    assert saved["verification"]["verified"] is True and saved["verification"]["details"]["after"]["tick"] == after["tick"]
    assert twin.step()["last_apply"] == result                   # later frames keep reporting it


def test_plan_that_fails_on_the_estimated_state_is_refused_with_its_reason():
    twin = _tie_lost_at_peak()
    fork = _fork(twin, lines=[0])          # P5 sees no problem at the nominal state, which still has the tie
    assert fork["verified_nominal"] is True and fork["verified_on_twin"] is False
    assert fork["apply_allowed"] is False and "hydro" in fork["refusal"]
    twin.enqueue({"cmd": "apply", "fork_id": fork["fork_id"]})
    frame = twin.step()
    assert frame["last_apply"]["status"] == "refused" and frame["last_apply"]["reason"] == fork["refusal"]
    assert frame["shed_load_mw"] == 0.0 and frame["last_apply"]["audit_id"] is None


def test_plan_the_estimated_state_does_not_need_is_refused():
    twin = CorridorTwin(TwinConfig(season="summer", start_minute=3 * 60, lookahead_every=1000))
    twin.step()
    twin.enqueue({"cmd": "trip_tie"})
    twin.step()
    fork = _fork(twin, tie_loss=True)                  # P5 plans a shed for the summer peak; at night hydro copes
    assert fork["verified_nominal"] is True and fork["twin_before"]["verified"] is True
    assert sum(fork["actions"]["shed_mw"].values()) > 0
    assert fork["apply_allowed"] is False and "needs no action" in fork["refusal"]


def test_apply_refuses_unknown_pending_and_stale_forks():
    twin = _tie_lost_at_peak(max_fork_age_ticks=1)
    twin.enqueue({"cmd": "apply", "fork_id": "F9-9"})
    assert "Unknown" in twin.step()["last_apply"]["reason"]
    twin.enqueue({"cmd": "fork", "lines": [], "tie_loss": True})
    fork_id = twin.step()["fork"]["fork_id"]
    twin.enqueue({"cmd": "apply", "fork_id": fork_id})
    assert "still being computed" in twin.step()["last_apply"]["reason"]
    twin.run_fork_jobs()
    twin.step()
    twin.enqueue({"cmd": "apply", "fork_id": fork_id})
    assert "ticks old" in twin.step()["last_apply"]["reason"]


def test_fork_while_paused_reports_its_result_without_advancing():
    twin = _tie_lost_at_peak()
    twin.enqueue({"cmd": "pause"})
    tick = twin.step()["tick"]
    twin.enqueue({"cmd": "fork", "lines": [], "tie_loss": True})
    assert twin.step()["fork"]["status"] == "pending"
    twin.run_fork_jobs()
    frame = twin.step()
    assert frame["fork"]["status"] == "ready" and frame["tick"] == tick and frame["mode"] == "paused"


def test_fork_needs_an_event():
    with pytest.raises(ValidationError):
        schema.command_adapter.validate_python({"cmd": "fork", "lines": []})
    with pytest.raises(ValidationError):
        schema.command_adapter.validate_python({"cmd": "fork", "lines": [1, 2, 3, 4]})


# --- schema parity with the frontend -----------------------------------------------------------

def _ts_type(annotation) -> str:
    if annotation == schema.Series:
        return "Series"
    if annotation == schema.Season:
        return "Season"
    origin, args = typing.get_origin(annotation), typing.get_args(annotation)
    if origin is typing.Annotated:
        return _ts_type(args[0])
    if origin is typing.Literal:
        return " | ".join(f'"{a}"' if isinstance(a, str) else str(a).lower() for a in args)
    if origin in (typing.Union, types.UnionType):
        return " | ".join(_ts_type(a) for a in args)
    if origin is list:
        inner = _ts_type(args[0])
        return f"({inner})[]" if "|" in inner else f"{inner}[]"
    if origin is dict:
        return f"Record<{_ts_type(args[0])}, {_ts_type(args[1])}>"
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return annotation.__name__
    return {str: "string", int: "number", float: "number", bool: "boolean", type(None): "null"}[annotation]


def test_typescript_types_match_the_pydantic_schema():
    source = TWIN_TYPES.read_text(encoding="utf-8")
    interfaces = {
        name: dict(re.findall(r"^\s*(\w+\??):\s*(.+?);\s*$", body, flags=re.M))
        for name, body in re.findall(r"export interface (\w+) \{(.*?)^\}", source, flags=re.M | re.S)
    }
    models = [m for name, m in vars(schema).items()
              if isinstance(m, type) and issubclass(m, BaseModel) and m is not BaseModel and not name.startswith("_")]
    assert {m.__name__ for m in models} == set(interfaces) - {"AckMessage", "ErrorMessage"}
    for model in models:
        expected = {name: _ts_type(field.annotation) for name, field in model.model_fields.items()}
        assert interfaces[model.__name__] == expected, model.__name__
    union = re.search(r"export type Command =(.*?);", source, flags=re.S).group(1)
    commands = typing.get_args(typing.get_args(schema.Command)[0])
    assert re.findall(r"\w+", union) == [c.__name__ for c in commands]


# --- API ---------------------------------------------------------------------------------------

@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(twin_api, "hub", TwinHub())
    with TestClient(app) as test_client:
        yield test_client


def _next(socket, kind: str) -> dict:
    for _ in range(50):
        message = socket.receive_json()
        if message["type"] == kind:
            return message
    raise AssertionError(f"no {kind} message")


def test_websocket_streams_frames_and_accepts_commands(client):
    with client.websocket_connect("/ws/twin") as socket:
        first = _next(socket, "frame")
        assert len(first["line_loading_pct"]) == 76 and len(first["bus_vm_pu_true"]) == 39
        socket.send_text("not json")
        assert _next(socket, "error")["detail"]
        socket.send_json({"cmd": "set_speed", "x": 20})
        assert _next(socket, "ack")["cmd"] == "set_speed"
        socket.send_json({"cmd": "trip_line", "line": 7})
        assert any(not _next(socket, "frame")["line_in_service"][7] for _ in range(10))


def test_two_sockets_share_one_twin(client):
    with client.websocket_connect("/ws/twin") as one, client.websocket_connect("/ws/twin") as two:
        one.send_json({"cmd": "trip_line", "line": 9})
        assert any(not _next(two, "frame")["line_in_service"][9] for _ in range(10))


def test_meter_list_matches_the_fault_index(client):
    meters = client.get("/api/twin/meters").json()
    assert [m["index"] for m in meters] == list(range(schema.N_METERS))
    assert meters[12]["label"] == TwinModel("summer").label(12)


def test_http_state_and_command(client):
    state = client.get("/api/twin/state")
    assert state.status_code == 200 and schema.Frame.model_validate(state.json())
    assert client.post("/api/twin/command", json={"cmd": "pause"}).status_code == 202
    assert client.post("/api/twin/command", json={"cmd": "trip_line", "line": -1}).status_code == 422
