from unittest import TestCase

import numpy as np
import torch
from torch_geometric.data import Batch

from cascadeguard.cascade_ml.calibration import (
    ConformalIntervalPredictor, TemperatureScaler, mc_dropout_predict,
)
from cascadeguard.cascade_ml.explain import CascadeExplainer
from cascadeguard.cascade_ml.gnn import CascadeGNN
from cascadeguard.cascade_ml.graph_builder import build_graph
from cascadeguard.cascade_ml.screening import ContingencyScreener, rank_baselines


def snapshot():
    return {
        "scenario_id": "fixture", "bus_ids": [0, 1, 2], "line_ids": [0, 1],
        "line_from_bus": [0, 1], "line_to_bus": [1, 2],
        "pre_bus_vm_pu": [1.0, 0.99, 0.98], "pre_bus_p_mw": [-100, 60, 40],
        "pre_bus_q_mvar": [-25, 15, 10], "pre_line_r_ohm": [5, 2],
        "pre_line_x_ohm": [25, 10], "pre_line_loading_pct": [35, 80],
        "initial_trips": [0], "failed_lines": [0, 1], "load_lost_mw": 40,
    }


class CascadeMLTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.previous_threads = torch.get_num_threads()
        torch.set_num_threads(2)

    @classmethod
    def tearDownClass(cls):
        torch.set_num_threads(cls.previous_threads)

    def test_graph_shapes_and_normalisation(self):
        graph = build_graph(snapshot())
        self.assertEqual(graph.x.shape, (3, 4))
        self.assertEqual(graph.edge_index.shape, (2, 4))
        torch.testing.assert_close(graph.x[0], torch.tensor([1.0, -1.0, -0.25, 1.0]))
        torch.testing.assert_close(graph.line_features[0], torch.tensor([0.5, 0.5, 0.35, 1.0]))
        torch.testing.assert_close(graph.edge_attr[:2], graph.edge_attr[2:])
        self.assertEqual(graph.y_lines.tolist(), [1, 1])
        self.assertEqual(graph.y_load_loss.item(), 40)

    def test_batched_forward_matches_individual_inference(self):
        torch.manual_seed(8)
        model = CascadeGNN().eval()
        first = build_graph(snapshot())
        second = build_graph({
            **snapshot(), "bus_ids": [0, 1], "line_ids": [0],
            "pre_bus_vm_pu": [1.0, 0.99], "pre_bus_p_mw": [-60, 60],
            "pre_bus_q_mvar": [-15, 15], "line_from_bus": [0], "line_to_bus": [1],
            "pre_line_r_ohm": [5], "pre_line_x_ohm": [25], "pre_line_loading_pct": [35],
        })
        with torch.no_grad():
            combined = model.predict_graph(Batch.from_data_list([first, second]))
            expected = torch.cat([model.predict_graph(g)["line_logits"] for g in (first, second)])
        torch.testing.assert_close(combined["line_logits"], expected)
        self.assertEqual(combined["graph_embedding"].shape, (2, 128))
        self.assertTrue(torch.isfinite(combined["load_loss_mw"]).all())

    def test_temperature_scaling_softens_overconfident_errors(self):
        scaler = TemperatureScaler()
        logits = np.array([8, 8, -8, -8, 8, -8], dtype=float)
        labels = np.array([1, 1, 0, 0, 0, 1])
        self.assertGreater(scaler.fit(logits, labels), 1)
        probs = scaler.predict_proba(logits)
        self.assertTrue(np.all((probs > 0) & (probs < 1)))
        np.testing.assert_array_equal(probs > 0.5, logits > 0)
        self.assertLess(probs[0], 0.9)

    def test_conformal_interval_has_expected_finite_sample_rank(self):
        model = ConformalIntervalPredictor(alpha=0.4)
        self.assertEqual(model.fit(np.zeros(4), np.array([1, 2, 3, 4])), 3)
        lower, upper = model.predict_interval(np.array([1, 5]))
        np.testing.assert_array_equal(lower, [0, 2])
        np.testing.assert_array_equal(upper, [4, 8])
        self.assertEqual(model.evaluate_coverage(np.array([1, 5]), np.array([3, 9])), 0.5)

    def test_dropout_sampling_restores_eval_mode(self):
        torch.manual_seed(8)
        model = CascadeGNN(dropout=0.3).eval()
        draws = mc_dropout_predict(model, Batch.from_data_list([build_graph(snapshot())]))
        self.assertEqual(draws["line_probs"].shape, (20, 2))
        self.assertTrue((draws["line_probs"].std(dim=0) > 0).all())
        self.assertFalse(model.training)
        self.assertFalse(model.dropout.training)

    def test_screening_returns_ranked_subset_and_recall(self):
        screener = ContingencyScreener(CascadeGNN())
        candidates = [[0], [1], [0, 1]]
        result = screener.screen_contingencies(snapshot(), candidates, top_k=2, batch_size=2)
        rows = result["top_contingencies"]
        self.assertEqual(result["total_screened"], 3)
        self.assertEqual(len(rows), 2)
        self.assertGreaterEqual(rows[0]["risk_score"], rows[1]["risk_score"])
        self.assertTrue(all(row["trips"] in candidates for row in rows))
        self.assertEqual(screener.evaluate_top_k_recall([[0], [1]], [[1], [0, 1]], k=2), 0.5)
        self.assertEqual(rank_baselines(snapshot(), candidates)["pre_line_loading_baseline"][0], [0, 1])

    def test_explainer_excludes_initial_trip_from_attribution(self):
        torch.manual_seed(8)
        result = CascadeExplainer(CascadeGNN(), epochs=3).explain_scenario(build_graph(snapshot()))
        self.assertEqual(result["method"], "GNNExplainer")
        self.assertEqual(result["initial_trips"], [0])
        self.assertEqual([line["line_index"] for line in result["critical_propagation_lines"]], [1])
