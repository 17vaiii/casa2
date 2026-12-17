# When does accounting for hidden demand improve mitigation?

[Open the interactive comparison](../public/data/stress/index.html) · [Group counts](../public/data/stress/summary.csv) · [All cases](../public/data/stress/cases.csv) · [Differences](../public/data/stress/differences.csv) · [Threshold checks](../public/data/stress/threshold.csv)

## Main finding

The largest practical benefit came when hidden demand pushed a surviving circuit past its trip threshold or made a planned correction too small. The benefit depends on the operating point. **At full circuit ratings none of the 144 single-line trials gained a verified recovery from the correction.** The five additional passes at full rating were all summer import-loss tests.

The sweep contains 900 paired trials. All starting states passed the intact check. Of these, 745 needed no intervention. In the remaining 155, meter-only planning passed 76 times (49.0%) and theft-aware planning passed 132 times (85.2%). The 36.1 percentage-point difference uses unrounded rates.

| Outcome on actual simulated demand | Cases |
| --- | ---: |
| Only theft-aware verified, less MW lost | 46 |
| Only theft-aware verified, more MW lost | 10 |
| Both verified, same MW loss within 0.01 MW | 820 |
| Both verified, meter-only lost less | 1 |
| Neither verified | 23 |

There were no meter-only verification wins. When both plans passed, the aware plan never lost less demand. Its advantage was avoiding failed verification. In the one opposite tradeoff, summer at 110% demand, 40% rating, 1× and line 0, the two plans shed 32.913 MW and 38.515 MW respectively.

### Line outages

All 31 extra line-outage passes were at 40%, 50% or 55% of nominal ampacity. In 11 trials meter-only loading was below 100% while the actual peak crossed 100%. In 20, the meter-only view already showed overload but its response failed on true demand. All 31 avoided a modeled cascade and lost less load. No additional line-outage passes occurred at 60% or 100% in this sample. Intermediate ratings were not tested.

### Loss of imports

The remaining 25 extra passes were summer tie-loss scenarios. In 15 the aware response reduced lost demand. In 10 the controlled shedding needed to pass was higher than the failed meter-only replay's total loss. For example, at normal ratings, 90% summer demand and 3×, the aware plan shed 123.045 MW while the meter-only replay lost 104.256 MW and failed verification. Tie loss uses a steady-state feasibility check. Repeated outcomes across ratings are correlated.

### Focused threshold check

Use monsoon, 110% metered demand (336.6 MW), 55% circuit rating (0.88 kA), and the section 0 A outage in the explorer. At 3× the meter-only view saw 98.51% loading, actual loading reached 102.08%, and the two plans lost 350.33 MW and zero respectively.

The follow-up swept 14 intensity levels with three estimated corrections at each level. At 1.25×, 5.72 MW hidden, actual loading was 99.985% and both passed. At 1.50×, 6.87 MW hidden, it was 100.282%. Meter-only took no action and lost 343.47 MW. The aware plan increased modeled imports by 43.661 MW and lost zero. Reducing the estimate by 25% delayed its response until 1.75×. Raising it by 25% triggered action at 1.25× before a trip was necessary. This brackets a transition for this one operating point. It is not a system-wide theft threshold.

## Design and reproduction

From the project root with backend dependencies installed, run in PowerShell:

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -B -m scripts.stress_study --jobs 4
.\.venv\Scripts\python.exe -B -m scripts.stress_threshold
.\.venv\Scripts\python.exe -B -m scripts.stress_check
```

The first command builds the portable HTML report and tables. The second regenerates the focused CSV. The third checks the full factorial grid, 225 zero-intensity controls, 15 overlaps with published baseline cases and four threshold overlaps. The standard validation pipeline is separate. Regenerate it first when changing the model.

- Three seasons × metered demand (90%, 100%, 110%) × current limit (40%, 50%, 55%, 60%, 100%) × hidden demand (0×, 1×, 3×, 5×) × five events. Events are single outages on lines 0, 22, 44 and 66, plus loss of the equivalent state-grid tie.
- Demand scales metered active and reactive load before seasonal dispatch. Rating scales all line current limits, leaving impedances unchanged. The hidden component uses substation-specific true and estimated nontechnical loss ratios times scaled metered MW, at 0.95 power factor. 5× corresponds to about 6.8% extra active demand in this dataset. The primary sweep assumes the multiplier is known. The follow-up perturbs just the estimates.
- Each view uses the same retrieval library, optimizer and verification rules. The planner forms its own dispatch estimate. Actions are replayed on a shared truth state including its dispatch, hydro limits and voltage controls. If a proposed plan fails its own verification, the replay uses no action. The CSV's approved fields mean model verification, not human dispatch approval. The saved_mw field is meter-only loss minus aware loss. Verification takes precedence, followed by lower lost demand with a 0.01 MW tolerance.
- The 42 follow-up runs are exploratory and separate from the 900. The synthetic grid, uniform equipment derating, abrupt relay thresholds and selected outages limit generalization. These counts are not expected utility failure rates. The experiment tests decision sensitivity to estimated hidden load, not detection accuracy or field performance.
