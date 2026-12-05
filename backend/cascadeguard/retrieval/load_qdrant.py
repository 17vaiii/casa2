# OWNER: P5 | NEEDS: P2,P4 | STATUS: ACTIVE
"""Populate Qdrant with cascade cases, theft cases, and copilot passages.

Start Qdrant from the repo root with ``docker compose up -d qdrant``, then from backend:

    python -m cascadeguard.retrieval.load_qdrant --url http://localhost:6333
"""

from __future__ import annotations

import argparse
import pickle
from pathlib import Path
from typing import Any

import joblib
from sklearn.feature_extraction.text import HashingVectorizer

from cascadeguard.copilot.retriever import load_corpus

MODEL_DIR = Path(__file__).resolve().parents[2] / "data" / "models"


def load_documents(store: Any) -> dict[str, int]:
    """Index heading-delimited passages with deterministic fixed-size vectors."""
    passages = load_corpus()
    if not passages:
        raise ValueError("The copilot corpus contains no passages")
    payloads = [passage.as_dict() for passage in passages]
    ids = [f"{p.doc_id}:{p.section}:{index}" for index, p in enumerate(passages)]
    encoder = HashingVectorizer(n_features=store.vector_size, ngram_range=(1, 2))
    vectors = encoder.transform(
        [f"{p.title} {p.section} {' '.join(p.tags)} {p.text}" for p in passages]
    ).toarray().tolist()
    store.upsert("documents", ids, vectors, payloads)
    hits = 0
    for external_id, vector in zip(ids, vectors):
        top = store.search("documents", vector, limit=1)
        hits += bool(top) and top[0]["id"] == external_id
    return {"points": len(ids), "self_hit_checks": len(ids), "self_hits": hits}


def load_all(store: Any) -> dict[str, Any]:
    """Upsert the case bases and documents, then report retrieval checks."""
    store.ensure_collections()
    report: dict[str, Any] = {}
    lib_path = MODEL_DIR / "mitigation" / "cascade_case_library.pkl"
    if lib_path.exists():
        with open(lib_path, "rb") as fh:
            lib = pickle.load(fh)
        n = lib.upsert_to_qdrant(store)
        hits = 0
        for i in range(0, n, max(1, n // 20)):
            top = lib.query_qdrant(store, lib.vectors[i], 1)
            hits += bool(top) and top[0]["payload"]["external_id"] == lib.cases[i]["case_id"]
        report["cascade_cases"] = {"points": n, "self_hit_checks": len(range(0, n, max(1, n // 20))), "self_hits": int(hits)}
    bundle_path = MODEL_DIR / "theft" / "theft_bundle.joblib"
    if bundle_path.exists():
        base = joblib.load(bundle_path)["case_base"]
        base.vector_size = int(getattr(store, "vector_size", 128))
        n = base.upsert_to_qdrant(store)
        vecs = base.padded_vectors()
        ids = [str(c) for c in base.cases.iloc[:, 0]]
        checks = list(range(0, n, max(1, n // 20)))
        hits = 0
        for i in checks:
            top = store.search("theft_cases", vecs[i].tolist(), limit=1)
            hits += bool(top) and top[0]["payload"]["external_id"] == ids[i]
        report["theft_cases"] = {"points": n, "self_hit_checks": len(checks), "self_hits": int(hits)}
    report["documents"] = load_documents(store)
    return report


def main() -> None:
    from cascadeguard.retrieval.case_store import QdrantCaseStore
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--url", default=None)
    a = p.parse_args()
    print(load_all(QdrantCaseStore(url=a.url)))


if __name__ == "__main__":
    main()
