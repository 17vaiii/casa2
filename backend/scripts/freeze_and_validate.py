"""Validate frozen datasets against JSON schemas and write versioned manifests."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys

import jsonschema
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data" / "processed"
CONTRACTS_DIR = ROOT / "contracts"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _to_json_record(row: dict) -> dict:
    out = {}
    for k, v in row.items():
        if isinstance(v, np.ndarray):
            out[k] = [x.item() if hasattr(x, "item") else x for x in v]
        elif isinstance(v, (np.integer,)):
            out[k] = int(v)
        elif isinstance(v, (np.floating,)):
            val = float(v)
            out[k] = 0.0 if abs(val) < 1e-12 else val
        elif isinstance(v, (np.bool_,)):
            out[k] = bool(v)
        elif isinstance(v, pd.Timestamp):
            out[k] = v.isoformat()
        elif v is pd.NaT or (isinstance(v, float) and np.isnan(v)):
            out[k] = None
        else:
            out[k] = v
    return out


def validate_and_manifest_cascade(seed: int = 42) -> dict:
    parquet_path = DATA_DIR / "cascade_dataset.parquet"
    schema_path = CONTRACTS_DIR / "scenario_record.schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    df = pd.read_parquet(parquet_path)

    # Clamp -0.0 in load_shed_pct / bengaluru_load_shed_pct
    for col in ("load_shed_pct", "bengaluru_load_shed_pct", "load_lost_mw", "bengaluru_load_lost_mw"):
        if col in df.columns:
            df[col] = df[col].clip(lower=0.0)
    df.to_parquet(parquet_path, index=False)

    records = df.to_dict(orient="records")
    for i, rec in enumerate(records):
        jsonschema.validate(instance=_to_json_record(rec), schema=schema)

    # Deterministic train / calibration / test split
    rng = np.random.default_rng(seed)
    scenario_ids = df["scenario_id"].tolist()
    perm = rng.permutation(len(scenario_ids))
    n_train = int(0.70 * len(scenario_ids))
    n_cal = int(0.15 * len(scenario_ids))
    splits = {
        "train": [scenario_ids[i] for i in perm[:n_train]],
        "calibration": [scenario_ids[i] for i in perm[n_train:n_train + n_cal]],
        "test": [scenario_ids[i] for i in perm[n_train + n_cal:]],
    }

    manifest = {
        "dataset_version": "1.0.0",
        "frozen_at": "2026-12-05",
        "seed": seed,
        "file": str(parquet_path.relative_to(ROOT)).replace("\\", "/"),
        "sha256": sha256_file(parquet_path),
        "schema": str(schema_path.relative_to(ROOT)).replace("\\", "/"),
        "schema_validated_rows": len(df),
        "topology_version": "corridor_v0.1.0",
        "season_preset_version": "1.0.0",
        "seasons": sorted(df["season"].unique().tolist()),
        "load_scales": sorted(df["load_scale"].unique().tolist()),
        "contingency_k_values": sorted(int(k) for k in df["contingency_k"].unique()),
        "generator_params": {
            "seasons": sorted(df["season"].unique().tolist()),
            "k_max": max(int(k) for k in df["contingency_k"].unique()),
            "load_scales": sorted(float(x) for x in df["load_scale"].unique()),
            "seed": seed,
        },
        "reproduce_command": (
            "backend\\.venv\\Scripts\\python.exe -m cascadeguard.data.scenario_generator "
            "--output data/processed/cascade_dataset.parquet "
            "--seasons monsoon post_monsoon summer --k-max 1 --load-scales 1.0 1.4 --seed 42 --backend joblib --workers 4"
        ),
        "row_count": int(len(df)),
        "column_count": int(len(df.columns)),
        "outcomes_summary": {
            "converged_count": int(df["converged"].sum()),
            "converged_rate": round(float(df["converged"].mean()), 4),
            "blackout_count": int(df["blackout"].sum()),
            "bengaluru_blackout_count": int(df["bengaluru_blackout"].sum()),
            "load_shed_gt_0_count": int((df["load_shed_pct"] > 0.1).sum()),
            "max_load_shed_pct": round(float(df["load_shed_pct"].max()), 2),
            "cascade_depth_counts": {str(k): int(v) for k, v in df["cascade_depth"].value_counts().items()},
        },
        "split_counts": {k: len(v) for k, v in splits.items()},
    }
    (DATA_DIR / "cascade_dataset_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {"manifest": manifest, "splits": splits}


def validate_and_manifest_meter() -> dict:
    parquet_path = DATA_DIR / "meter_readings.parquet"
    schema_path = CONTRACTS_DIR / "meter_data.schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    df = pd.read_parquet(parquet_path)

    # Validate sample of rows across every theft_type and lookalike_type
    sample_df = df.groupby(["theft_type", "lookalike_type", "split"], observed=True).head(5)
    for rec in sample_df.to_dict(orient="records"):
        jsonschema.validate(instance=_to_json_record(rec), schema=schema)

    # Verify look-alikes are never labeled as theft
    lookalike_rows = df[df["lookalike_type"] != "none"]
    assert (lookalike_rows["theft_type"] == "none").all(), "Look-alike must have theft_type=='none'"
    assert (~lookalike_rows["is_event"]).all(), "Look-alike must have is_event==False"

    # Verify no consumer crosses splits
    splits_per_consumer = df.groupby("consumer_id")["split"].nunique()
    assert (splits_per_consumer == 1).all(), "Consumer crossed splits!"

    consumer_splits = (
        df[["consumer_id", "split"]]
        .drop_duplicates()
        .groupby("split")["consumer_id"]
        .apply(list)
        .to_dict()
    )

    manifest = {
        "dataset_version": "1.0.0",
        "frozen_at": "2026-12-05",
        "seed": int(df["scenario_seed"].iloc[0]),
        "file": str(parquet_path.relative_to(ROOT)).replace("\\", "/"),
        "sha256": sha256_file(parquet_path),
        "schema": str(schema_path.relative_to(ROOT)).replace("\\", "/"),
        "rules_config": "configs/theft/theft_injection.yaml",
        "generator_params": {
            "consumers": int(df["consumer_id"].nunique()),
            "days": int((df["timestamp"].max() - df["timestamp"].min()).days) + 1,
            "interval_minutes": 60,
            "theft_fraction": 0.25,
            "lookalike_fraction": 0.25,
            "seed": int(df["scenario_seed"].iloc[0]),
        },
        "reproduce_command": (
            "backend\\.venv\\Scripts\\python.exe -m cascadeguard.data.meter_generator "
            "--output data/processed/meter_readings.parquet "
            "--consumers 250 --days 60 --interval-minutes 60 --theft-fraction 0.25 --lookalike-fraction 0.25 --seed 42"
        ),
        "public_dataset_sources": [
            "SGCC Electricity Theft Dataset (State Grid Corporation of China, 42,372 consumers)",
            "Irish CER / ISSDA Smart Metering Trial (30-min residential and SME)",
            "London Low Carbon London Smart Meter Dataset (half-hourly)",
        ],
        "row_count": int(len(df)),
        "consumer_count": int(df["consumer_id"].nunique()),
        "theft_type_consumers": {str(k): int(v) for k, v in df.groupby("theft_type")["consumer_id"].nunique().items()},
        "lookalike_type_consumers": {str(k): int(v) for k, v in df.groupby("lookalike_type")["consumer_id"].nunique().items()},
        "split_consumers": {k: len(v) for k, v in consumer_splits.items()},
        "calibration_split_alias": "validation",
    }
    (DATA_DIR / "meter_dataset_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {"manifest": manifest, "consumer_splits": consumer_splits}


def write_split_manifest(cascade_splits: dict, meter_splits: dict, seed: int = 42) -> dict:
    split_manifest = {
        "manifest_version": "1.0.0",
        "frozen_at": "2026-12-05",
        "seed": seed,
        "grids": {
            "train_eval_grids": [
                {"grid_id": "corridor_v0", "topology_version": "corridor_v0.1.0", "held_out": False},
                {"grid_id": "ieee14", "topology_version": "ieee14_v1.0.0", "held_out": False},
            ],
            "held_out_grids": [
                {"grid_id": "ieee39", "topology_version": "ieee39_v1.0.0", "held_out": True},
                {"grid_id": "ieee118", "topology_version": "ieee118_v1.0.0", "held_out": True},
            ],
        },
        "cascade_scenarios": {
            "dataset_file": "data/processed/cascade_dataset.parquet",
            "split_ratios": {"train": 0.70, "calibration": 0.15, "test": 0.15},
            "counts": {k: len(v) for k, v in cascade_splits.items()},
            "scenario_ids": cascade_splits,
        },
        "smart_meter": {
            "dataset_file": "data/processed/meter_readings.parquet",
            "grouping_key": "consumer_id",
            "calibration_split_name": "validation",
            "split_ratios": {"train": 0.70, "validation": 0.15, "test": 0.15},
            "counts": {k: len(v) for k, v in meter_splits.items()},
            "consumer_ids": meter_splits,
        },
    }
    (DATA_DIR / "split_manifest.json").write_text(json.dumps(split_manifest, indent=2), encoding="utf-8")
    return split_manifest


def main() -> None:
    c_res = validate_and_manifest_cascade(seed=42)
    m_res = validate_and_manifest_meter()
    s_res = write_split_manifest(c_res["splits"], m_res["consumer_splits"], seed=42)
    print("Cascade manifest:", json.dumps(c_res["manifest"], indent=2))
    print("Meter manifest:", json.dumps(m_res["manifest"], indent=2))
    print("Split manifest written: grids held_out =", [g["grid_id"] for g in s_res["grids"]["held_out_grids"]])


if __name__ == "__main__":
    main()
