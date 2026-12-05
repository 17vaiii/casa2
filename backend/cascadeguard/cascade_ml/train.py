"""Train, calibrate, and compare cascade prediction models on simulator data."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score, roc_auc_score
import torch
from torch import nn
from torch.utils.data import DataLoader
from torch_geometric.data import Batch
import yaml

from cascadeguard.cascade_ml.baselines import TabularBaselines, extract_tabular_features
from cascadeguard.cascade_ml.calibration import (
    ConformalIntervalPredictor, TemperatureScaler, compute_ece, mc_dropout_predict,
)
from cascadeguard.cascade_ml.gnn import CascadeGNN
from cascadeguard.cascade_ml.graph_builder import build_graph

ROOT = Path(__file__).resolve().parents[2]
MODEL_CONFIG = ROOT / "configs/model/gnn.yaml"
METRICS_NAME = "cascade_ml_metrics.json"


def make_loader(frame, batch_size, shuffle=False):
    graphs = [build_graph(row) for row in frame.to_dict(orient="records")]
    return DataLoader(graphs, batch_size=batch_size, shuffle=shuffle, collate_fn=Batch.from_data_list)


def split_dataset(df, dataset, seed, include_synthetic, use_manifest):
    if "held_out" in df.columns:
        known = df.loc[~df.held_out]
        if not include_synthetic:
            known = known.loc[~known.grid_id.str.startswith("synthetic_")]
        # Hold one operating point per training topology out of model fitting.
        is_calibration = known.load_scale.eq(known.groupby("grid_id").load_scale.transform("max"))
        train, calibration = known.loc[~is_calibration], known.loc[is_calibration]
        test = df.loc[df.held_out]
    else:
        manifest = dataset.parent / "split_manifest.json"
        splits = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() and use_manifest else {}
        ids = splits.get("cascade_scenarios", {}).get("scenario_ids", {})
        if ids and all(df.scenario_id.isin(ids.get(key, [])).any() for key in ("train", "calibration", "test")):
            train, calibration, test = (df.loc[df.scenario_id.isin(ids[key])] for key in ("train", "calibration", "test"))
        else:
            shuffled = df.sample(frac=1, random_state=seed)
            n = len(shuffled)
            train, calibration, test = shuffled.iloc[:int(n*.7)], shuffled.iloc[int(n*.7):int(n*.85)], shuffled.iloc[int(n*.85):]
    if any(frame.empty for frame in (train, calibration, test)):
        raise ValueError("Training, calibration and test splits must all contain scenarios")
    return train, calibration, test


@torch.no_grad()
def collect_predictions(model, loader, mc_samples=0, alpha=0.1):
    model.eval()
    collected = {}
    for batch in loader:
        out = model.predict_graph(batch)
        values = {
            "logits": out["line_logits"], "lines": batch.y_lines,
            "initial_trips": batch.line_features[:, 3].bool(),
            "size": out["cascade_size"].flatten(), "size_true": batch.y_cascade_size,
            "load": out["load_loss_mw"].flatten(), "load_true": batch.y_load_loss,
            "cascade": out["has_cascade_prob"].flatten(), "cascade_true": batch.y_has_cascade,
        }
        if mc_samples:
            mc = mc_dropout_predict(model, batch, mc_samples)
            samples = mc["load_loss_mw"].squeeze(-1)
            values.update(mc_probs=mc["line_probs"].mean(0),
                          mc_lower=torch.quantile(samples, alpha / 2, dim=0),
                          mc_upper=torch.quantile(samples, 1 - alpha / 2, dim=0))
        for name, value in values.items():
            collected.setdefault(name, []).append(value.cpu().numpy())
    return {name: np.concatenate(parts) for name, parts in collected.items()}


def evaluate(model, frame, batch_size, scaler, conformal, mc_samples):
    p = collect_predictions(model, make_loader(frame, batch_size), mc_samples, conformal.alpha)
    probs = scaler.predict_proba(p["logits"])
    unscaled = torch.from_numpy(p["logits"]).sigmoid().numpy()
    lo, hi = conformal.predict_interval(p["load"])
    eligible = ~p["initial_trips"]
    return {
        "line_failure_f1": float(f1_score(p["lines"], probs > 0.5, zero_division=0)),
        "propagated_line_f1": float(f1_score(p["lines"][eligible], probs[eligible] > 0.5, zero_division=0)),
        "cascade_f1": float(f1_score(p["cascade_true"], p["cascade"] > 0.5, zero_division=0)),
        "cascade_roc_auc": float(roc_auc_score(p["cascade_true"], p["cascade"])) if len(np.unique(p["cascade_true"])) == 2 else None,
        "cascade_size_mae": float(np.mean(np.abs(p["size"] - p["size_true"]))),
        "load_loss_mae_mw": float(np.mean(np.abs(p["load"] - p["load_true"]))),
        "uncalibrated_ece": compute_ece(unscaled, p["lines"]),
        "calibrated_ece": compute_ece(probs, p["lines"]),
        "temperature_T": scaler.temperature,
        "conformal_quantile_mw": conformal.q_val,
        "conformal_target_coverage": 1 - conformal.alpha,
        "conformal_empirical_coverage": float(np.mean((p["load_true"] >= lo) & (p["load_true"] <= hi))),
        "conformal_mean_width_mw": float(np.mean(hi - lo)),
        "mc_dropout_ece": compute_ece(p["mc_probs"], p["lines"]),
        "mc_dropout_interval_coverage": float(np.mean((p["load_true"] >= p["mc_lower"]) & (p["load_true"] <= p["mc_upper"]))),
        "mc_dropout_mean_width_mw": float(np.mean(p["mc_upper"] - p["mc_lower"])),
        "mc_dropout_samples": mc_samples,
        "propagated_cases": int(np.sum(p["cascade_true"])),
    }


def log_report(report_path: Path, run_name: str, tracking_uri: str) -> dict:
    import mlflow

    if tracking_uri.startswith(("http://", "https://")):
        with urlopen(f"{tracking_uri.rstrip('/')}/health", timeout=3):
            pass
    report = json.loads(report_path.read_text(encoding="utf-8"))
    mlflow.set_tracking_uri(tracking_uri)
    mlflow.set_experiment("cascadeguard-p3-generalisation")

    def numeric_metrics(values, prefix=""):
        for name, value in values.items():
            key = f"{prefix}{name}"
            if isinstance(value, dict):
                yield from numeric_metrics(value, key + ".")
            elif type(value) in (int, float):
                yield key, value

    with mlflow.start_run(run_name=run_name) as run:
        provenance = report["provenance"]
        params = {"train_grids": ",".join(provenance["train_grids"]),
                  "test_grids": ",".join(report["held_out"]),
                  "dataset_sha256": provenance["dataset_sha256"],
                  "training_config": json.dumps(provenance["config"]),
                  "seed": provenance["seed"]}
        mlflow.log_params(params)
        for group in ("gnn_metrics", "baseline_metrics", "held_out"):
            mlflow.log_metrics(dict(numeric_metrics(report[group], group + ".")))
        mlflow.log_artifact(str(report_path))
        experiment_id, run_id = run.info.experiment_id, run.info.run_id
    tracking = {"status": "logged", "uri": tracking_uri, "experiment_id": experiment_id, "run_id": run_id}
    report["tracking"] = tracking
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return tracking


def train_pipeline(
    dataset_path="data/processed/cascade_dataset.parquet", output_dir="data/models",
    epochs=None, batch_size=None, learning_rate=None, seed=None, sample_limit=None,
    *, include_synthetic=True, config_path=MODEL_CONFIG,
):
    cfg = yaml.safe_load(Path(config_path).read_text(encoding="utf-8"))
    settings = cfg["training"]
    epochs = settings["epochs"] if epochs is None else epochs
    batch_size = settings["batch_size"] if batch_size is None else batch_size
    learning_rate = settings["learning_rate"] if learning_rate is None else learning_rate
    seed = settings["seed"] if seed is None else seed
    settings.update(epochs=epochs, batch_size=batch_size, learning_rate=learning_rate, seed=seed)
    torch.set_num_threads(settings["cpu_threads"])
    torch.manual_seed(seed)
    dataset = Path(dataset_path)
    df = pd.read_parquet(dataset)
    if sample_limit is not None and len(df) > sample_limit:
        df = df.sample(n=sample_limit, random_state=seed)
    train, cal, test = split_dataset(df, dataset, seed, include_synthetic, sample_limit is None)
    print(f"Split: train={len(train)}, calibration={len(cal)}, test={len(test)}", flush=True)
    baselines = TabularBaselines(random_state=seed)
    baselines.fit(*extract_tabular_features(train), train.failed_lines.map(len).to_numpy())

    def score_baselines(frame):
        return baselines.evaluate(*extract_tabular_features(frame), frame.failed_lines.map(len).to_numpy())

    model = CascadeGNN(**cfg["model"])
    with torch.no_grad():
        model.head_cascade_size[-1].bias.fill_(1.0)
        model.head_load_loss[-1].bias.fill_(1.0)
    optimizer = torch.optim.AdamW(model.parameters(), lr=learning_rate, weight_decay=settings["weight_decay"])
    line_loss = nn.BCEWithLogitsLoss(pos_weight=torch.tensor([settings["line_positive_weight"]]))
    bce = nn.BCEWithLogitsLoss()
    huber = nn.SmoothL1Loss()
    weights = settings["loss_weights"]
    train_loader = make_loader(train, batch_size, shuffle=True)
    for epoch in range(epochs):
        model.train()
        total_loss = 0.0
        for batch in train_loader:
            optimizer.zero_grad()
            out = model.predict_graph(batch)
            loss = (
                weights["line"] * line_loss(out["line_logits"], batch.y_lines)
                + weights["size"] * huber(out["cascade_size"].flatten(), batch.y_cascade_size)
                + weights["load"] * huber(out["load_loss_mw"].flatten().log1p(), batch.y_load_loss.clamp_min(0).log1p())
                + weights["cascade"] * bce(out["has_cascade_logit"].flatten(), batch.y_has_cascade)
            )
            loss.backward()
            optimizer.step()
            total_loss += loss.item()
        print(f"Epoch {epoch+1}/{epochs}: train loss {total_loss/len(train_loader):.4f}", flush=True)

    calibration = cfg["calibration"]
    cal_outputs = collect_predictions(model, make_loader(cal, batch_size))
    scaler = TemperatureScaler()
    scaler.fit(cal_outputs["logits"], cal_outputs["lines"])
    conformal = ConformalIntervalPredictor(alpha=calibration["alpha"])
    conformal.fit(cal_outputs["load"], cal_outputs["load_true"])

    def evaluate_frame(frame):
        return evaluate(model, frame, batch_size, scaler, conformal, calibration["mc_samples"])

    with dataset.open("rb") as stream:
        dataset_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    provenance = {"dataset_path": str(dataset), "dataset_sha256": dataset_sha256,
                  "seed": seed, "config": cfg, "train_grids": sorted(train.grid_id.unique()) if "grid_id" in train else [],
                  "includes_synthetic": bool("grid_id" in train and train.grid_id.str.startswith("synthetic_").any()),
                  "test_scenario_sha256": hashlib.sha256(
                      "\n".join(sorted(test.scenario_id)).encode("utf-8")
                  ).hexdigest() if "scenario_id" in test else None,
                  "test_rating_policies": test.rating_policy.value_counts().to_dict() if "rating_policy" in test else {}}
    gnn_metrics = evaluate_frame(test)
    report = {
        "provenance": provenance, "gnn_metrics": gnn_metrics, "baseline_metrics": score_baselines(test),
        "test_auc": gnn_metrics["cascade_roc_auc"],
        "conformal_coverage": gnn_metrics["conformal_empirical_coverage"],
        "temperature": gnn_metrics["temperature_T"],
        "model_version": "cascade-gnn-p3",
        "train_samples": len(train), "val_samples": len(cal), "test_samples": len(test),
        "held_out": {grid: {"samples": len(group), "gnn_metrics": evaluate_frame(group),
                            "baseline_metrics": score_baselines(group)}
                     for grid, group in test.groupby("grid_id")} if "held_out" in test else {},
    }
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    torch.save({"model_state": model.state_dict(), "model_config": cfg["model"], "temperature": scaler.temperature,
                "conformal_q": conformal.q_val, "metrics": report["gnn_metrics"],
                "baseline_metrics": report["baseline_metrics"], "provenance": provenance}, out_dir / "cascade_gnn.pt")
    (out_dir / METRICS_NAME).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def save_ablation(a_dir, b_dir):
    a_path, b_path = Path(a_dir) / METRICS_NAME, Path(b_dir) / METRICS_NAME
    a, b = (json.loads(path.read_text(encoding="utf-8")) for path in (a_path, b_path))
    if a["provenance"]["test_scenario_sha256"] != b["provenance"]["test_scenario_sha256"]:
        raise ValueError("Ablation runs must use identical held-out scenarios")
    path = ROOT / "data/processed/generalisation_ablation.json"
    summary = {"run_a_with_synthetic": a, "run_b_without_synthetic": b, "comparison": []}
    for grid, case in a["held_out"].items():
        a_metrics, b_metrics = case["gnn_metrics"], b["held_out"][grid]["gnn_metrics"]
        for name in ("line_failure_f1", "propagated_line_f1", "cascade_f1", "cascade_size_mae",
                     "load_loss_mae_mw", "calibrated_ece", "conformal_empirical_coverage",
                     "mc_dropout_ece", "mc_dropout_interval_coverage"):
            summary["comparison"].append({"grid": grid, "metric": name, "run_a": a_metrics[name], "run_b": b_metrics[name]})
    path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    (ROOT.parent / "public/data" / METRICS_NAME).write_bytes(a_path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset")
    parser.add_argument("--output-dir", default="data/models")
    parser.add_argument("--config", type=Path, default=MODEL_CONFIG)
    parser.add_argument("--epochs", type=int)
    parser.add_argument("--batch-size", type=int)
    parser.add_argument("--lr", type=float)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--ablation", action="store_true")
    parser.add_argument("--log-only", action="store_true", help="Log already-trained ablation runs")
    parser.add_argument("--tracking-uri", default=os.getenv("MLFLOW_TRACKING_URI", "http://127.0.0.1:5000"))
    args = parser.parse_args()
    ablation = args.ablation or args.log_only
    a_dir = Path(args.output_dir)
    b_dir = a_dir / "ablation_without_synthetic"
    runs = [(a_dir, True, "A-with-synthetic"), (b_dir, False, "B-without-synthetic")] if ablation else [(a_dir, True, "cascade-training")]
    failed = []
    for directory, synthetic, name in runs:
        if not args.log_only:
            dataset = args.dataset or ("data/processed/multi_topology_scenarios.parquet" if ablation else "data/processed/cascade_dataset.parquet")
            train_pipeline(dataset, directory, args.epochs, args.batch_size, args.lr,
                           sample_limit=args.limit, include_synthetic=synthetic, config_path=args.config)
        try:
            print(log_report(directory / METRICS_NAME, name, args.tracking_uri))
        except (URLError, TimeoutError) as exc:
            failed.append(name)
            print(f"MLflow unavailable for {name}: {exc}")
    if ablation:
        save_ablation(a_dir, b_dir)
    if failed:
        raise SystemExit("Reports saved. MLflow logging pending for " + ", ".join(failed))


if __name__ == "__main__":
    main()
