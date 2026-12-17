"""Held-out inference using the installed API models, without training or audit writes."""
import hashlib
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score, roc_auc_score

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/processed"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def cascade_metrics():
    import torch
    from cascadeguard.api.main import _load_p3_model
    from cascadeguard.cascade_ml.train import collect_predictions, make_loader

    torch.set_num_threads(2)
    model, temperature, radius, provenance = _load_p3_model()
    path = DATA / "multi_topology_scenarios.parquet"
    if digest(path) != provenance["dataset_sha256"]:
        raise ValueError("GNN checkpoint and evaluation dataset have different hashes")
    df = pd.read_parquet(path)
    test = df.loc[df.held_out]
    ids = "\n".join(sorted(test.scenario_id)).encode()
    if hashlib.sha256(ids).hexdigest() != provenance["test_scenario_sha256"]:
        raise ValueError("Held-out scenario IDs differ from training manifest")
    p = collect_predictions(model, make_loader(test, 16))
    eligible = ~p["initial_trips"]
    error = np.abs(p["load"] - p["load_true"])
    return dict(n=len(test), positives=int(p["cascade_true"].sum()),
                grids=test.grid_id.value_counts().to_dict(),
                cascade_f1=float(f1_score(p["cascade_true"], p["cascade"] > .5)),
                cascade_roc_auc=float(roc_auc_score(p["cascade_true"], p["cascade"])),
                propagated_line_f1=float(f1_score(p["lines"][eligible], p["logits"][eligible] / temperature > 0)),
                load_loss_mae_mw=float(error.mean()), cascade_size_mae=float(np.abs(p["size"] - p["size_true"]).mean()),
                interval_coverage=float((error <= radius).mean()), interval_radius_mw=radius)


def theft_metrics():
    from cascadeguard.theft.metrics import ranking_metrics
    from cascadeguard.theft.service import load_bundle
    from cascadeguard.theft.supervised import model_matrix

    bundle = load_bundle()
    meta = pd.read_parquet(DATA / "theft/consumer_scores.parquet").set_index("consumer_id", verify_integrity=True)
    test = meta.loc[meta.split == "test"]
    features = pd.read_parquet(DATA / "theft/consumer_features.parquet").set_index("consumer_id", verify_integrity=True)
    x = features.loc[test.index]
    scores = bundle["unsupervised"].score(x)
    scores["s_gbm"] = bundle["supervised"].predict_proba(model_matrix(x, test.consumer_type))
    prob = bundle["fusion"].predict_proba(x.join(scores))
    k = int(bundle["config"]["inspection"]["capacity_k"])
    if k > len(test) or not np.isfinite(prob).all():
        raise ValueError("Invalid theft predictions or inspection capacity")
    candidates = {"threshold": scores.s_threshold_baseline, "gbm": scores.s_gbm, "fusion": prob}
    return {name: ranking_metrics(test.is_theft, values, k, test.theft_type.to_numpy())
            for name, values in candidates.items()}
