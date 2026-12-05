from unittest import TestCase

import numpy as np
import pandas as pd

from cascadeguard.theft.energy_balance import feeder_balance
from cascadeguard.theft.fairness import fairness_report
from cascadeguard.theft.feeder_sim import DistributionDataset
from cascadeguard.theft.fusion import FusionModel
from cascadeguard.theft.hidden_load import hidden_load_vector
from cascadeguard.theft.reason_codes import consumer_reason_codes
from cascadeguard.theft.technical_loss import FeederSpec, LossCurve, run_feeder_power_flow


class TheftTests(TestCase):
    def test_feeder_physics_loss_is_positive_and_increases_with_load(self):
        spec = FeederSpec("F1", [0.5], [100], dt_ids=["DT1"])
        light = run_feeder_power_flow(spec, [20])
        heavy = run_feeder_power_flow(spec, [60])
        self.assertGreater(light["loss_kw"], 0)
        self.assertGreater(heavy["loss_kw"], light["loss_kw"])
        self.assertAlmostEqual(heavy["loss_kw"], heavy["trunk_loss_kw"] + heavy["dt_loss_kw"].sum(), places=5)

    def test_feeder_balance_flags_excess_above_technical_loss(self):
        shape = (1, 144)
        meters = np.full(shape, 9.0)
        inputs = np.full(shape, 10.0)
        inputs[:, 72:] += 3
        ds = DistributionDataset(
            timestamps=pd.date_range("2025-01-01", periods=144, freq="h"),
            history_end=72, interval_hours=1.0, feeders=pd.DataFrame({"feeder_id": ["F1"]}),
            dts=pd.DataFrame(), consumers=pd.DataFrame({"feeder_id": ["F1"]}),
            metered_kwh=meters, true_kwh=inputs - 1, dt_input_kwh=np.empty((0, 144)),
            feeder_input_kwh=inputs, true_dt_loss_kwh=np.empty((0, 144)),
            true_trunk_loss_kwh=np.ones(shape), tamper_log=pd.DataFrame(),
            curves={"F1": {"feeder": LossCurve(1, 0, 0)}},
        )
        balance = feeder_balance(ds)
        np.testing.assert_array_equal(balance.residual_kwh[:, :72], np.zeros((1, 72)))
        self.assertAlmostEqual(balance.summary.iloc[0].residual_kwh_recent, 216)
        self.assertTrue(balance.summary.iloc[0].flagged)

    def test_fusion_ranks_synthetic_evidence_and_produces_intervals(self):
        train = pd.DataFrame({"s_gbm": [0.1, 0.2, 0.3, 0.6, 0.8, 0.9], "f_feeder_z": [0, 0, 1, 4, 5, 5]})
        cal = pd.DataFrame({"s_gbm": [0.15, 0.33, 0.65, 0.85], "f_feeder_z": [0, 0.2, 3, 5]})
        model = FusionModel().fit(train, np.array([0, 0, 0, 1, 1, 1]), cal, np.array([0, 0, 1, 1]))
        scores = model.predict_proba(pd.DataFrame({"s_gbm": [0.1, 0.9], "f_feeder_z": [0, 5]}))
        self.assertLess(scores[0], scores[1])
        self.assertGreater(model.temperature, 0)
        intervals = model.probability_interval(scores)
        self.assertEqual(intervals.shape, (2, 2))
        self.assertTrue(np.all(intervals[:, 0] <= intervals[:, 1]))
        self.assertTrue(np.all((intervals >= 0) & (intervals <= 1)))

    def test_reason_codes_include_mitigating_evidence(self):
        features = pd.Series({"f_min7_ratio": 0.4, "f_feeder_z": 4, "f_missing_frac": 0.10})
        codes = {row["code"]: row for row in consumer_reason_codes(features, feeder_id="F1")}
        self.assertEqual(codes["CONSUMPTION_DROP"]["kind"], "supporting")
        self.assertIn("F1", codes["FEEDER_RESIDUAL"]["text"])
        self.assertLess(codes["MISSING_READS"]["weight"], 0)
        self.assertEqual(codes["MISSING_READS"]["kind"], "mitigating")

    def test_fairness_counts_false_flags_at_each_operating_point(self):
        frame = pd.DataFrame({"area": ["A", "A", "B", "B"], "prob": [0.99, 0.1, 0.8, 0.2],
                              "is_theft": [True, False, False, True]})
        points = fairness_report(frame, k=1, groups=("area",))["operating_points"]
        self.assertEqual(points["top_k"]["overall_fpr"], 0)
        self.assertEqual(points["threshold"]["overall_fpr"], 0.5)
        by_area = {item["group"]: item for item in points["threshold"]["by_group"]}
        self.assertEqual(by_area["A"]["tpr"], 1)
        self.assertEqual(by_area["B"]["fpr"], 1)

    def test_hidden_load_uses_metered_demand_and_clamps_negative_ratio(self):
        ratios = pd.DataFrame({"substation": ["A", "B", "UNKNOWN"], "est_ntl_ratio": [0.1, -0.2, 0.8]})
        vector = hidden_load_vector(ratios, {"A": 50, "B": 60}, intensity=2, confidence={"A": 0.8})
        self.assertEqual([row["bus_id"] for row in vector], ["A", "B"])
        self.assertEqual([row["hidden_load_mw"] for row in vector], [10, 0])
        self.assertEqual(vector[0]["confidence"], 0.8)
