import json
from unittest.mock import patch

import pytest
import numpy as np
from types import SimpleNamespace

from cascadeguard.grid.corridor_model import load_corridor_config
from cascadeguard.mitigation.network import Actions, Event, build_state, evaluate_outcome
from cascadeguard.mitigation.service import mitigation_request
from cascadeguard.mitigation.optimizer import Sensitivity, solve_milp
from cascadeguard.mitigation import load_config


@pytest.mark.parametrize("loading,expected", [(90., "optimal"), (105., "infeasible")])
def test_solver_handles_no_remaining_controls(loading, expected):
    state = SimpleNamespace(cfg=load_config(), hydro=SimpleNamespace(min_mw=100., max_mw=300.))
    sens = Sensitivity([], [0], np.array([loading]), np.zeros((1, 0)), np.zeros(0),
                       200., np.zeros(0), np.zeros(0))
    assert solve_milp(sens, state, 96.)["status"] == expected


def test_post_monsoon_circuit_rating_regression():
    current = mitigation_request(dict(season="post_monsoon", lines=[0]))
    assert current["before"]["total_lost_mw"] == 0
    assert current["before"]["max_loading_pct"] == pytest.approx(55.365, abs=.01)
    assert current["stage"] == "no_action_needed"

    # Recreate the historical folded pair as two individual circuits.
    cfg = load_corridor_config()
    cfg["lines"].update(r_ohm_per_km=.04, x_ohm_per_km=.36, c_nf_per_km=10, max_i_ka=.8)
    with patch("cascadeguard.grid.corridor_model.load_corridor_config", return_value=cfg):
        legacy = build_state("post_monsoon")
    before = evaluate_outcome(legacy, Event([0]), Actions())
    assert legacy.hydro.base_mw == pytest.approx(353.569, abs=.001)
    assert before["max_loading_pct"] == pytest.approx(110.623, abs=.01)
    assert before["cascade"] and before["total_lost_mw"] == pytest.approx(342)


def test_island_without_energised_lines_is_json_safe():
    result = mitigation_request(dict(season="monsoon", lines=[0, 1]))
    assert result["before"]["max_loading_pct"] is None
    assert not result["recommendation"]["verified"]
    json.dumps(result, allow_nan=False)
