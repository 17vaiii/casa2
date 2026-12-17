# Reproducing CascadeGuard results

See the [paired stress experiment](stress-study.md) for demand, ampacity and hidden-load sensitivity.

From the repository root in PowerShell, with the backend runtime and test dependencies installed, run:

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -B -m scripts.validate --jobs 3 --publish
.\.venv\Scripts\python.exe -B -m scripts.validate --check
```

Use Python 3.12. On Linux replace the executable with the environment's Python.
The full run takes several minutes. For a shorter rehearsal use `--quick` without
`--publish`. Unpublished results go to `backend/build/validation[-quick]`.
The production run executes pytest, solves AC base cases, runs the scenario sweep,
checks API responses using a temporary audit database, re-evaluates both trained
models and stages the report before replacing the public files. The last file
written is the manifest. Rerun after an interrupted publish. Restart an already
running backend after model or configuration changes and reload the browser.

Open the [printable report](../public/data/validation.html) or visit
`/results` in the app. CSV tables cover [events](../public/data/mitigation_results.csv),
[seasonal comparisons](../public/data/seasonal_comparison.csv),
[shared-demand comparisons](../public/data/theft_aware_mitigation.csv),
[theft detection](../public/data/inspection_comparison.csv) and
[cascade prediction](../public/data/cascade_evaluation.csv). JSON and backend
Parquet files carry the corresponding study data. The basic Parquet converter
leaves validation outputs alone. CI checks the manifest against the evaluation
code, configuration, data, model files and public exports. It does not rerun the
full sweep. Timestamps and measured runtimes vary.

## Why post-monsoon line 0 changed

The archived topology in `backend/cascadeguard/data/cascade_sim/config/topology.yaml`
describes a folded pair. Its builder doubles R and X and halves C and current rating
when constructing the parallel circuits. The current `configs/grids/corridor_v0.yaml`
already describes two explicit circuits. Its values are applied per circuit.
The old dashboard file lacked this distinction. Reconstructing the legacy
electrical parameters in memory reproduced the saved hydro dispatch, loss and
43.661 MW corrective import. This identifies the numerical cause without changing
the current network to force a particular result.

| Per-circuit quantity | Legacy reconstruction | Current |
| --- | ---: | ---: |
| Resistance, Ω/km | 0.040 | 0.020 |
| Reactance, Ω/km | 0.36 | 0.18 |
| Capacitance, nF/km | 10 | 20 |
| Current rating, kA | 0.80 | 1.60 |
| Base hydro, MW | 353.569 | 347.646 |
| Maximum loading after outage | 110.62% | 55.36% |
| Loss before action, MW | 342 | 0 |

The regression test in `backend/tests/test_validation.py` covers both interpretations.
These are assumed model values. Utility measurements would be needed to choose a
field rating. Keep the historical model separate from the operational simulator.

## Reading the evidence

- Each season has 76 single outages, 60 seeded pairs, the explicit section 0
  double outage, tie loss and 20 tie-plus-line cases. These are sampled scenarios,
  not an exhaustive study. The normal-rating sweep produced no secondary cascade.
  Use `python -B -m scripts.demo_cascade` for the separate synthetic stress case.
- Compare the same season, outage, tie status and hidden demand. The main table
  uses hidden load off. The live column calls the API's mitigation service with
  retrieval. The cold column disables retrieval. The library can contain seen
  events, so this is a service comparison, not an unseen-case retrieval test.
  Means cover all cases needing intervention, including failed plans.
- Nine API checks replay line 0, the section 0 pair and tie loss in each season.
  The gate compares loss within 0.001 MW, verification flags and cascade status.
  The shared-demand experiment separately replays both plans on identical
  synthetic true load at 3×. Stable controls count toward the denominator.
- The GNN uses the checkpoint's hashed held-out scenarios. Theft inference uses
  stored test features joined to labels by consumer ID. Neither task retrains
  models. Synthetic inspection labels are not field evidence. The IEEE and
  corridor checks use one AC solver and a 0.001 MW balance tolerance. Independent
  solver comparison and utility validation remain separate work.
