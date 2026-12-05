# Consolidated Pre-Deployment Results

The consolidation harness was rerun for Phase 5. The throughput row uses the matched sequential and Ray benchmark recorded in Phase 1. The mitigation and hidden-demand rows summarize stored evaluation studies.

Reproduce the consolidation from the repository root with `backend\.venv\Scripts\python.exe backend\scripts\consolidate_results.py`. Raw results are in `backend/data/processed/consolidated_results.json`.

## Summary table

| Results section | Key observed metrics | Evidence |
| --- | --- | --- |
| Cascade prediction | Held-out propagated-line F1 0.235; load-loss MAE 543.30 MW; ECE 0.131 unscaled, 0.111 temperature-scaled, 0.124 MC dropout; interval coverage 100.0% conformal and 32.4% MC dropout | `cascade_ml_metrics.json`, `generalisation_ablation.json` |
| Screening and explanation | N-2/N-3 GNN recall@10 0%/10%; degree 70%/30%; screen-and-verify speedup 9.06×/8.53× over 96 AC-simulated candidates per order; mean attribution line overlap 0.0% over 6 propagated cases | `screening_nk_verified.json`, `explanation_case.json` |
| Mitigation | Matched 12-case study, optimizer mean load lost 124.17 MW and verification rate 33.3%; mean runtime 1.076 s without retrieval and 0.874 s with retrieval | `mitigation/comparison_study.json` |
| Theft and inspection | Fusion AUROC 0.9189, PR-AUC 0.7164, P@40 65.0%; threshold FPR 0.10%; expected-value strategy 2648.15 kWh/visit on simulated truth | `theft_metrics.json`, `p4.md` |
| Combined workflow | 1,764 matched cases; AC simulator MAE 53.86 → 0.08 MW and GNN MAE 51.69 → 11.11 MW when estimated hidden demand was included in the historical experiment | `theft/t9_theft_aware_cascade.parquet` |
| Platform | Local API predict 197.21 ms, screen 14.82 ms, mitigate 1736.89 ms; sequential 6,874.78 and four-worker Ray 11,942.37 scenarios/hour, 1.74× on the matched 228-scenario workload | `consolidated_results.json`, `throughput/throughput_benchmark.json` |
