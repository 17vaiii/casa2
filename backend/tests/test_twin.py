"""Tests for the digital twin (``cascadeguard.twin``)."""

from __future__ import annotations

from pathlib import Path
import re
import types
import typing

from fastapi.testclient import TestClient
import numpy as np
from pydantic import BaseModel, ValidationError
import pytest

from cascadeguard.api import audit
from cascadeguard.api.main import app
from cascadeguard.twin import api as twin_api
from cascadeguard.twin import schema
from cascadeguard.twin.engine import CorridorTwin, TwinConfig
from cascadeguard.twin.hub import TwinHub
from cascadeguard.twin.profile import SYNTHETIC_HOURLY, daily_profile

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
        return [{k: v for k, v in f.items() if k not in ("timings_ms", "run_id")} for f in frames]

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


# --- schema parity with the frontend -----------------------------------------------------------

def _ts_type(annotation) -> str:
    if annotation == schema.Series:
        return "Series"
    if annotation == schema.Season:
        return "Season"
    origin, args = typing.get_origin(annotation), typing.get_args(annotation)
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


def test_http_state_and_command(client):
    state = client.get("/api/twin/state")
    assert state.status_code == 200 and schema.Frame.model_validate(state.json())
    assert client.post("/api/twin/command", json={"cmd": "pause"}).status_code == 202
    assert client.post("/api/twin/command", json={"cmd": "trip_line", "line": -1}).status_code == 422
