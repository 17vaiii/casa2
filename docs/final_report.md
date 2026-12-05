# CascadeGuard Sharavathi final report

## P1 · Problem, corridor model and simulation

CascadeGuard supports grid-resilience planning and loss investigation on a modeled Sharavathi–Bengaluru corridor. A disturbance can reroute flow and overload neighboring equipment. Unmetered demand can also make the operating point inferred from meter readings differ from the physical demand. The project contributes to SDG 9 by evaluating infrastructure resilience and inspection prioritization in a reproducible test environment.

The 39-bus model uses public corridor context and assumed electrical parameters. Seasonal snapshots represent monsoon, post-monsoon and summer operation. The simulator resolves AC power flow, detects islanding and repeats overload trips until the configured termination condition. The benchmark results apply to these modeled conditions.

## P2 · Infrastructure, data and deployment

The local platform uses FastAPI, Parquet datasets, a SQLite audit log, MLflow for tracking and Qdrant for case and document retrieval. A sequential and a four-worker local Ray run used the same 228 contingencies and seed. The audit log records recommendation provenance and verification or review state. Phase 4 passed 28 tests and 69 subtests on the project machine.

Cloud architecture was designed around portable storage and parallel workers. The reported throughput and latency are local measurements. Cloud deployment and cloud spending were not measured in this study.

## P3 · Graph learning, calibration and generalisation

The CascadeGNN consumes intact-state electrical features and an initial outage mask. It predicts line failures, cascade extent and load loss. Two experiments shared the same 216 held-out IEEE 118 and corridor scenarios. Adding synthetic training graphs raised corridor propagated-line F1 from 0.049 to 0.967 and lowered IEEE 118 propagated-line F1 from 0.356 to 0.197. Load-loss MAE improved on both grids. The stress fixture capped thermal ratings using intact current plus 25% headroom.

Temperature scaling improved ECE on the overall held-out set. The conformal intervals achieved complete coverage but averaged roughly 6.56 GW in width. MC dropout intervals were narrower and undercovered. Screening was faster than simulating every candidate but recalled fewer top cases than the degree baseline. GNNExplainer highlighted zero simulator-propagated lines in the six evaluated cases. Those limits matter when using scores or attribution to prioritize reviews.

## P4 · Loss analysis, inspection and fairness

The loss pipeline estimates technical losses and then ranks unexplained feeder residuals and consumer evidence. The output supports human investigation. At the 0.5 threshold, the synthetic fairness audit recorded five false flags among 5,017 negative cases. The top 40 flagged no negative cases and identified 40 of 264 labeled positive cases. Those figures describe the audit cohort. The separate held-out consumer-model evaluation is shown in the summary table. The [P4 report](p4/p4.md) records subgroup denominators, dataset selection and limitations.

The historical matched-case study evaluates how the same outage changes when estimated hidden demand is included. Its saved GNN measurements reflect that experiment's checkpoint. The current walkthrough displays live results from the installed model.

## P5 · Mitigation, retrieval, copilot and dashboard

The mitigation service proposes bounded remedial actions, re-simulates them and exposes the verification outcome. It can use similar cases as warm starts and return a cited incident brief. The React SPA uses MapLibre GL for the corridor map and Plotly.js for loss, heatmap and inspection charts. Operator, Planner and Loss Analyst preferences highlight the relevant work. The Manager view records acknowledgments against advisory inspection leads, and the simulation view can preview a verified outcome.

The [demo script](p5/demo.md) maps the current React routes to the PRD sequence. The [Playwright recorder](../scripts/demo_walkthrough.py) captures the real application and records the values it receives from the API.

### Consolidated results

| Results section | Key observed metrics | Evidence |
| --- | --- | --- |
| Cascade prediction | Held-out propagated-line F1 0.235; load-loss MAE 543.30 MW; ECE 0.131 unscaled, 0.111 temperature-scaled, 0.124 MC dropout; interval coverage 100.0% conformal and 32.4% MC dropout | `cascade_ml_metrics.json`, `generalisation_ablation.json` |
| Screening and explanation | N-2/N-3 GNN recall@10 0%/10%; degree 70%/30%; screen-and-verify speedup 9.06×/8.53× over 96 AC-simulated candidates per order; mean attribution line overlap 0.0% over 6 propagated cases | `screening_nk_verified.json`, `explanation_case.json` |
| Mitigation | Matched 12-case study, optimizer mean load lost 124.17 MW and verification rate 33.3%; mean runtime 1.076 s without retrieval and 0.874 s with retrieval | `mitigation/comparison_study.json` |
| Theft and inspection | Fusion AUROC 0.9189, PR-AUC 0.7164, P@40 65.0%; threshold FPR 0.10%; expected-value strategy 2648.15 kWh/visit on simulated truth | `theft_metrics.json`, `p4.md` |
| Combined workflow | 1,764 matched cases; AC simulator MAE 53.86 → 0.08 MW and GNN MAE 51.69 → 11.11 MW when estimated hidden demand was included in the historical experiment | `theft/t9_theft_aware_cascade.parquet` |
| Platform | Local API predict 197.21 ms, screen 14.82 ms, mitigate 1736.89 ms; sequential 6,874.78 and four-worker Ray 11,942.37 scenarios/hour, 1.74× on the matched 228-scenario workload | `consolidated_results.json`, `throughput/throughput_benchmark.json` |

See [consolidation and reproduction details](../backend/docs/consolidated_results.md).
