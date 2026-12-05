# OWNER: P3 | STATUS: ACTIVE
"""Classical ML baselines (Random Forest, Logistic Regression, Gradient Boosting).

Implements P3-2 benchmark comparison against the Cascade GNN.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any
import numpy as np
import pandas as pd
import yaml
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor, GradientBoostingClassifier, GradientBoostingRegressor
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score, mean_absolute_error


def extract_tabular_features(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Extract flat tabular features from cascade scenario records.
    
    Features:
      - load_scale (float)
      - contingency_k (int)
      - num_initial_trips (int)
      - mean_pre_line_loading (float)
      - max_pre_line_loading (float)
      - min_pre_bus_vm (float)
      - total_pre_p_mw (float)
      - season encoding (one-hot: monsoon, post_monsoon, summer)
    
    Returns:
      (X, y_cascade_binary, y_load_loss_mw)
    """
    rows = []
    y_cascade = []
    y_loss = []

    for _, row in df.iterrows():
        load_scale = float(row.get("load_scale", 1.0))
        k = int(row.get("contingency_k", 1))
        raw_init = row.get("initial_trips")
        initial_trips = list(raw_init) if raw_init is not None else []

        raw_fail = row.get("failed_lines")
        failed_lines = list(raw_fail) if raw_fail is not None else []

        raw_load = row.get("pre_line_loading_pct")
        loadings = np.asarray(raw_load if raw_load is not None else [0.0], dtype=float)

        raw_vm = row.get("pre_bus_vm_pu")
        vms = np.asarray(raw_vm if raw_vm is not None else [1.0], dtype=float)

        raw_p = row.get("pre_bus_p_mw")
        p_mws = np.asarray(raw_p if raw_p is not None else [0.0], dtype=float)

        season = str(row.get("season", "monsoon"))
        s_monsoon = 1.0 if season == "monsoon" else 0.0
        s_post = 1.0 if season == "post_monsoon" else 0.0
        s_summer = 1.0 if season == "summer" else 0.0

        feat = [
            load_scale,
            float(k),
            float(len(initial_trips)),
            float(np.mean(loadings)),
            float(np.max(loadings)),
            float(np.min(vms)),
            float(np.sum(p_mws)),
            s_monsoon,
            s_post,
            s_summer,
        ]
        rows.append(feat)

        has_propagation = 1 if len(failed_lines) > len(initial_trips) else 0
        y_cascade.append(has_propagation)

        loss = float(row.get("bengaluru_load_lost_mw", row.get("load_lost_mw", 0.0)))
        y_loss.append(loss)

    X = np.asarray(rows, dtype=np.float32)
    y_cascade = np.asarray(y_cascade, dtype=np.int64)
    y_loss = np.asarray(y_loss, dtype=np.float32)
    return X, y_cascade, y_loss


def load_baseline_config() -> dict:
    path = Path(__file__).resolve().parents[2] / "configs/model/baselines.yaml"
    return yaml.safe_load(path.read_text(encoding="utf-8"))


class TabularBaselines:
    """Fit and compare tabular cascade classifiers and regressors."""

    def __init__(self, random_state: int = 42):
        cfg = load_baseline_config()
        self.classifiers = {
            "random_forest": RandomForestClassifier(**cfg["random_forest"], random_state=random_state),
            "logistic_regression": LogisticRegression(**cfg["logistic_regression"], random_state=random_state),
            "gradient_boosting": GradientBoostingClassifier(**cfg["gradient_boosting"], random_state=random_state),
        }
        self.loss_regressors = {
            "random_forest": RandomForestRegressor(**cfg["random_forest"], random_state=random_state),
            "logistic_regression": Ridge(**cfg["ridge"], random_state=random_state),
            "gradient_boosting": GradientBoostingRegressor(**cfg["gradient_boosting"], random_state=random_state),
        }
        self.size_regressor = GradientBoostingRegressor(**cfg["gradient_boosting"], random_state=random_state)

    def fit(self, X_train, y_cascade_train, y_loss_train, y_size_train=None) -> None:
        single_class = len(np.unique(y_cascade_train)) < 2
        for name, model in self.classifiers.items():
            if single_class:
                model = self.classifiers[name] = DummyClassifier(strategy="most_frequent")
            model.fit(X_train, y_cascade_train)
        for model in self.loss_regressors.values():
            model.fit(X_train, y_loss_train)
        if y_size_train is not None:
            self.size_regressor.fit(X_train, y_size_train)

    def evaluate(self, X_test, y_cascade_test, y_loss_test, y_size_test=None) -> dict[str, Any]:
        metrics = {}
        for name, model in self.classifiers.items():
            predictions = model.predict(X_test)
            probabilities = model.predict_proba(X_test)
            positive = probabilities[:, list(model.classes_).index(1)] if 1 in model.classes_ else np.zeros(len(X_test))
            metrics[name] = {
                "accuracy": float(accuracy_score(y_cascade_test, predictions)),
                "f1": float(f1_score(y_cascade_test, predictions, zero_division=0)),
                "roc_auc": float(roc_auc_score(y_cascade_test, positive)) if len(np.unique(y_cascade_test)) == 2 else None,
                "load_loss_mae": float(mean_absolute_error(y_loss_test, self.loss_regressors[name].predict(X_test))),
            }
        if y_size_test is not None:
            metrics["gradient_boosting"]["cascade_size_mae"] = float(
                mean_absolute_error(y_size_test, self.size_regressor.predict(X_test))
            )
        return metrics
