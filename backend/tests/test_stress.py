from fastapi.testclient import TestClient
import pytest

from cascadeguard.api.main import app
from cascadeguard.mitigation.service import _state

client = TestClient(app)
demo = dict(season="monsoon", demand=1.1, rating=.55, intensity=3, section=0, circuit="A")


def compare(**changes):
    response = client.post("/api/stress-compare", json={**demo, **changes})
    assert response.status_code == 200, response.text
    return response.json()


def test_live_stress_replays_both_plans_without_altering_the_normal_grid():
    grid = _state("monsoon", False, 3.0)
    old = grid.net.line.max_i_ka.copy()
    result = compare()
    assert result["meter_loading"] < 100 < result["actual_loading"]
    assert result["meter_mw"] == pytest.approx(350.33, abs=.005)
    assert not result["meter_ok"] and result["aware_ok"]
    assert result["aware_mw"] == 0
    assert [t["line"] for t in result["meter_trips"]] == [0, 1]
    assert [t["line"] for t in result["aware_trips"]] == [0]
    assert result["aware_actions"]["tie_delta_mw"] == pytest.approx(43.661)
    assert grid.net.line.max_i_ka.equals(old)


def test_live_stress_controls():
    assert compare(intensity=0)["result"] == "tie"
    assert compare(intensity=1.25)["result"] == "tie"
    assert compare(intensity=1.5)["result"] == "aware_only"
    assert compare(rating=1)["meter_mw"] == 0
    assert compare(circuit="Tie")["meter_trips"] == []
    assert compare(circuit="B", section=37)["meter_trips"][0]["line"] == 75
    assert compare(circuit="Both")["actual_loading"] is None


@pytest.mark.parametrize("bad", [dict(rating=0), dict(section=38), dict(intensity=5.25)])
def test_reject_invalid_stress_settings(bad):
    assert client.post("/api/stress-compare", json={**demo, **bad}).status_code == 422
