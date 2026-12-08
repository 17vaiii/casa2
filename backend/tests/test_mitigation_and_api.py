from tempfile import TemporaryDirectory
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
import pandas as pd
import torch

from cascadeguard.api import audit
from cascadeguard.api.main import app
from cascadeguard.copilot.citations import check_brief
from cascadeguard.mitigation import verifier
from cascadeguard.mitigation.network import Actions, Event, build_state, evaluate_outcome
from cascadeguard.mitigation.verifier import describe_actions


class MitigationTests(TestCase):
    def test_mitigation_replays_selected_actions_in_ac_simulation(self):
        state = build_state("post_monsoon")
        event = Event([0, 1])
        with patch.object(verifier, "optimise", wraps=verifier.optimise) as optimise:
            result = verifier.mitigate(state, event)
        self.assertFalse(result["before"]["verified"])
        optimise.assert_called_once()
        recommendation = result["recommendation"]
        replay = evaluate_outcome(state, event, Actions.from_dict(recommendation["actions"]))
        self.assertEqual(replay["verified"], recommendation["verified"])
        self.assertAlmostEqual(replay["total_lost_mw"], recommendation["total_lost_mw"], places=1)
        if not replay["verified"]:
            self.assertTrue(result["stage"].startswith("unverified_"))

    def test_citations_remove_invalid_markers_and_report_unsupported_claims(self):
        facts = "Verified outcome was 12 MW."
        passages = {1: "Review the simulated outcome before acting."}
        grounded = check_brief("The simulated outcome was 12 MW [1].", facts, passages)
        self.assertTrue(grounded["grounded"])
        invalid = check_brief("Guaranteed to save 99 MW [1] [9].", facts, passages)
        self.assertEqual(invalid["cited"], [1])
        self.assertEqual(invalid["invalid_citations"], [9])
        self.assertNotIn("[9]", invalid["text"])
        self.assertEqual(invalid["unsupported_numbers"], [99])
        self.assertFalse(invalid["grounded"])

    def test_describe_actions_checks_hydro_bounds_and_no_action(self):
        state = build_state("post_monsoon")
        self.assertEqual(
            describe_actions(Actions().as_dict(), {"verified": True, "n_actions": 0, "hydro_delta_mw": 2.5}, state),
            ["No action required."],
        )
        over_text = describe_actions(
            {"tie_delta_mw": 0.0, "shed_mw": {}, "open_lines": [], "caps_off": []},
            {"verified": False, "n_actions": 1, "hydro_delta_mw": 300.0, "hydro_mw": state.hydro.max_mw + 100.0},
            state,
        )
        self.assertTrue(any("exceeds" in line for line in over_text))
        self.assertFalse(any("within the" in line for line in over_text))


class ApiTests(TestCase):
    @classmethod
    def setUpClass(cls):
        threads = torch.get_num_threads()
        cls.addClassCleanup(torch.set_num_threads, threads)
        torch.set_num_threads(2)

    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(audit, "DEFAULT_DB", Path(folder) / "audit.sqlite3"))
        self.client = self.enterContext(TestClient(app))

    def test_health(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "storage_mode": "local"})

    def test_cors_allows_frontend_port_3000(self):
        response = self.client.options(
            "/api/predict",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("access-control-allow-origin"), "http://localhost:3000")

    def test_predict(self):
        response = self.client.post("/api/predict", json={"snapshot": self.snapshot()})
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["scenario_id"], "api-fixture")
        self.assertEqual(set(result["line_failure_probabilities"]), {"line_0", "line_1"})
        self.assertTrue(all(0 <= p <= 1 for p in result["line_failure_probabilities"].values()))
        self.assertTrue(all("name" in line for line in result["critical_lines"]))
        lower, upper = result["load_loss_conformal_interval"]
        self.assertLessEqual(lower, result["predicted_load_lost_mw"])
        self.assertGreaterEqual(upper, result["predicted_load_lost_mw"])

    def test_screen(self):
        response = self.client.post("/api/screen", json={
            "snapshot": self.snapshot(),
            "options": {"candidate_trips": [[0], [1]], "top_k": 1, "verify": True, "grid_id": "ieee14"},
        })
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["total_screened"], 2)
        self.assertEqual(len(result["shortlisted_verified"]), 1)
        self.assertEqual(result["shortlisted_verified"][0]["trips"], result["top_contingencies"][0]["trips"])
        self.assertTrue(result["shortlisted_verified"][0]["verified_outcome"]["converged"])

    def test_mitigate_writes_verification_to_audit_log(self):
        response = self.client.post("/api/mitigate", json={
            "snapshot": {"season": "post_monsoon", "lines": [0]},
            "options": {"use_retrieval": False},
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertTrue(body["requires_operator_approval"])
        self.assertIn("max_loading_pct", body["before"])
        saved = self.client.get(f"/api/audit/recommendations/{body['audit_id']}")
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["verification"]["verified"], body["recommendation"]["verified"])

    def test_theft_score_returns_ranked_leads_and_keeps_readings_out_of_audit(self):
        times = pd.date_range("2025-01-01", periods=24 * 28, freq="h", tz="UTC")
        readings = [
            {"consumer_id": f"C000000{consumer}", "feeder_id": "F1", "consumer_type": "residential",
             "timestamp": timestamp.isoformat(),
             "metered_kwh": 0.25 if consumer == 1 and index >= 24 * 14 else 1.25 + (index % 24) / 24}
            for consumer in (1, 2) for index, timestamp in enumerate(times)
        ]
        response = self.client.post("/api/theft-score", json={
            "snapshot": {"readings": readings, "history_end": times[24 * 14].isoformat()},
            "options": {"top_k": 2},
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertEqual(len(body["leads"]), 2)
        scores = [lead["score"] for lead in body["leads"]]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertTrue(all(0 <= score <= 1 for score in scores))
        saved = self.client.get(f"/api/audit/recommendations/{body['audit_id']}")
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertNotIn("metered_kwh", saved.text)
        self.assertTrue(saved.json()["data_fingerprint"].startswith("sha256:"))

    def test_audit_create_verify_and_read(self):
        recommendation = {"kind": "test", "actions": []}
        created = self.client.post("/api/audit/recommendations",
                                   json={"recommendation": recommendation, "data_refs": ["fixture"]})
        self.assertEqual(created.status_code, 201, created.text)
        body = created.json()
        self.assertIsNone(body["verification"])
        url = f"/api/audit/recommendations/{body['audit_id']}"
        update = self.client.post(url + "/verification", json={"verified": True, "outcome": "replayed"})
        self.assertEqual(update.status_code, 200, update.text)
        saved = self.client.get(url).json()
        self.assertEqual(saved["recommendation"], recommendation)
        self.assertEqual(saved["data_refs"], ["fixture"])
        self.assertEqual(saved["verification"]["outcome"], "replayed")
        self.assertEqual(saved["data_fingerprint"], body["data_fingerprint"])
        self.assertEqual(self.client.get(url + "-missing").status_code, 404)

    @staticmethod
    def snapshot():
        # A compact two-line input using the first two IEEE 14 physical branches.
        return {
            "scenario_id": "api-fixture", "bus_ids": [0, 1, 4], "line_ids": [0, 1],
            "line_from_bus": [0, 0], "line_to_bus": [1, 2],
            "pre_bus_vm_pu": [1.0, 1.0, 1.0],
            "pre_bus_p_mw": [-20, 10, 10], "pre_bus_q_mvar": [-2, 1, 1],
            "pre_line_r_ohm": [0.1, 0.2], "pre_line_x_ohm": [0.2, 0.3],
            "pre_line_loading_pct": [20, 10], "initial_trips": [0],
        }
