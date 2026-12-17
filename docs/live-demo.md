# CascadeGuard demonstration

## Eight-minute presentation

Before presenting, check [health](http://127.0.0.1:3011/health). Open [Simulation](http://127.0.0.1:3011/simulate), [Loss & Theft](http://127.0.0.1:3011/loss-theft), [Live comparison](http://127.0.0.1:3011/simulate?mode=stress), [Benchmarks](http://127.0.0.1:3011/results) and [Stress study](http://127.0.0.1:3011/data/stress/index.html) in separate tabs. The comparison runs immediately. Click **Run without hidden load** there before presenting, then return to Simulation.

**Opening question** — “If the control room sees 98.51% loading, is it safe to leave the grid alone?”

| Time | Show | What to say |
| --- | --- | --- |
| 0:00–0:50 | Monsoon, section 0, Ckt A, theft awareness and tie loss off. Run, then select Both and rerun. Open Trip Timeline. | “One outage costs zero MW. Both circuits failing together costs 306 MW. Both failures were imposed at step zero. Watch for a later trip in the next example.” |
| 0:50–2:00 | Synthetic Injection Lab → FDR-PNY-04 → Step Bypass → 1.4, 14 days, 4 affected → Score Demo Snapshot. Show the counts, then switch to Loss & Theft and open a saved lead. | “The scorer ranks inspections. A field visit would establish what happened. The comparison uses previously estimated substation losses.” |
| 2:00–3:45 | In Live comparison show the zero-hidden-load control. Ask the opening question again. Click Run 350.33 MW preset, then Replay trips. | “The conventional plan sees 98.51%. The actual peak is 102.08%, so the parallel circuit trips. The aware plan increases imports by 43.661 MW and holds loading at 90.15%. Both plans faced the same demand.” |
| 3:45–4:40 | Keep all settings except Hidden load. Run at 1.25× and 1.5×, then restore the preset. | “At 99.98% both plans pass. At 100.28% the conventional case loses 343.47 MW. This threshold depends on the scenario.” |
| 4:40–5:45 | Standard simulation → Summer → theft awareness off → State-Grid Tie-Loss Scenario → Run Simulation → Mitigation and Evidence. | “Controlled shedding reduces loss from 157.82 to 123.05 MW. A verified plan can still interrupt some demand.” |
| 5:45–6:35 | Disable tie loss. Select Monsoon. Open Screening & Predict → Screen N-2 Contingencies. | “The GNN ranks up to 75 candidate pairs. The simulator checks the shortlist. A high score alone cannot establish a cascade.” |
| 6:35–8:00 | Show Benchmarks, then the separate Stress study. Start with all filters cleared. Select 100% rating, then 55%, Monsoon, 110% demand, 3× and N-1 [0]. | “The nine baseline controls tied at six passes each. Among 155 stress cases needing action, 132 aware plans passed versus 76 conventional. At full rating no single-line case gained a verified recovery. This is a conditional benefit.” |

**Three-minute cut** — Spend 30 seconds on the no-hidden-load control, 90 seconds on the preset and replay, 30 seconds on the threshold and 30 seconds on the study. If the API is unavailable, use the [saved study](../public/data/stress/index.html) and identify it as a recorded experiment.

**If challenged** — Of 56 additional verified outcomes, 46 reduced lost MW and 10 lost more MW to pass checks. Neither plan passed in 23 cases. The intensities scale loss estimates. The scenario assumes 55% circuit capacity. These results describe simulations, not field performance.

## Detailed walkthrough and backups

Use the section and circuit controls to choose the outage. Selecting an asset on the schematic only changes what you inspect.

## 1. Distinguish an outage from a cascade

For the live paired demonstration choose **Live stress comparison · 350.33 MW demo**
or [open the preset](http://127.0.0.1:3011/simulate?mode=stress).
Opening it runs both plans. Use **Replay trips** to show the initial outage and
the secondary overload. The figures come from a fresh POST to
`/api/stress-compare`. This is a synthetic scenario with 110% monsoon demand,
55% circuit capacity, 3× hidden demand and section 0 circuit A out.

Conventional planning sees 98.51% loading and takes no action. The shared grid
reaches 102.08%, trips the parallel line and loses 350.33 MW. Theft-aware
planning sees 102.05% and raises imports by 43.661 MW. The same grid reaches
90.15%, with no second trip or lost load. Choose **Run without hidden load** to
show the control. Try 1.25× and 1.5× with **Run comparison** to show the threshold.
Use **Run 350.33 MW preset** to restore the demonstration. These settings are
isolated from the standard simulator and never operate equipment.

Choose Monsoon, section 0, Ckt A, theft awareness off and tie loss unchecked. Click **Run Simulation**. Look at the backend result and Timeline. One imposed trip left 0 MW lost. Repeat with **Both**. Both lines went out at iteration zero and 306 MW was lost. This is a severe initial outage. There was no secondary trip.

For a genuine cascade, run the following from the repository root in PowerShell.

```powershell
Push-Location backend
.\.venv\Scripts\python.exe -B -m scripts.demo_cascade
Pop-Location
```

The script compares the same summer outage twice. In the second run it sets circuit B's rating to 1.5 times its initial current, about 28% of its original rating, in memory only. A trips at iteration 0. Power redistributes and B reaches 132.5%, tripping at iteration 1. Loss rises from 0 to 414 MW across the two scenarios. The proposed fallback leaves 163.04 MW lost and fails verification. Do not present it as a safe recovery.

The simulator solves successive steady-state AC power flows, checks islands and drops demand without supply. It trips lines at or above 100% and repeats until stable, unable to solve or capped at 20 iterations. Iterations are not elapsed seconds.

## 2. Show a verified recovery

Choose Summer, theft awareness off and enable tie loss. Run and open **Mitigation** and **Evidence**. Losing imported power creates a generation deficit. A retrieved plan passed a fresh simulation. Controlled shedding of 123.045 MW at Peenya replaced 157.824 MW of modeled uncontrolled loss, preserving 34.78 MW. Verification can allow deliberate shedding.

Click **Compare demand assumptions** with the multiplier at 3×. Before action, modeled loss changed from 157.824 to 158.401 MW. Both plans left 123.045 MW lost. This compares two modeled demand assumptions. The correction uses stored substation loss estimates. Scoring a new meter sample does not update them.

## 3. Show how a meter becomes an inspection lead

Open **Synthetic Injection Lab** on Simulation. Choose a feeder and **Step Bypass**, then **Score Demo Snapshot**. The modal shows scored consumers, model version and ranked lead count. **Nighttime Drift** provides a second pattern. To show individual scores and confidence, use a saved lead or run this fixed example from the repository root in PowerShell.

```powershell
$snapshot = Get-Content ./cascadeguard-smoke-input.json -Raw | ConvertFrom-Json
$body = @{snapshot=$snapshot; options=@{top_k=5}} | ConvertTo-Json -Depth 12
$result = Invoke-RestMethod http://127.0.0.1:3011/api/theft-score -Method Post -ContentType application/json -Body $body
$result.leads[0] | Format-List
```

The sample's top score was 0.9451 with high confidence. Examine the reasons and uncertainty. An unusual drop can have legitimate causes. Field inspection is required.

Open [Loss & Theft](http://127.0.0.1:3011/loss-theft) for a separate saved dataset. Filter by feeder, change inspection capacity and compare priority with model score. Inspect an individual lead's history against peers. The dashboard does not refresh from the lab.

## 4. Screen many outages

Disable tie loss. Choose Monsoon and theft awareness off. Click **Screen N-2 Contingencies** and open **Screening & Predict**. The graph neural network ranks a bounded sample of up to 75 pairs. The backend returned 10 simulation checks. Compare predictions with verified outcomes. A ranking is not proof that a cascade occurs.

The schematic and telemetry replay are illustrative. [Results](http://127.0.0.1:3011/results) uses the latest published validation run. To demonstrate parity, choose post-monsoon, section 0, A only, no tie loss and hidden demand off. The study and live service both show zero lost MW. Selecting Both disconnects 342 MW. See [validation](validation.md) for the historical difference.

## Restart if needed

From the repository root in separate PowerShell terminals, with the existing dependencies installed, run the backend first.

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -B -m uvicorn main:app --port 8011
```

```powershell
$env:CASCADEGUARD_API_TARGET = "http://127.0.0.1:8011"
npm run dev -- --host 127.0.0.1 --port 3011 --strictPort
```

Check [health](http://127.0.0.1:3011/health). Mitigation and scoring calls append records to the local audit database. All recommendations are advisory.
