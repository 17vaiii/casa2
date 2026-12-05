# CascadeGuard React walkthrough

Use the modeled states and synthetic inspection leads. Keep the backend connection indicator visible when starting the recording. Read the numbers from the current results and show the verification status beside each recommendation.

## Prerequisites

From the repository root, start FastAPI and Vite in separate PowerShell windows.

```powershell
$env:CASCADEGUARD_AUDIT_DB = Join-Path $env:TEMP 'cascadeguard-demo-audit.sqlite3'
.\backend\.venv\Scripts\python.exe backend/main.py
```

```powershell
npm run dev -- --strictPort
```

Port 3000 must serve CascadeGuard. If another app is using it, leave that app running and start CascadeGuard on a free port with `--port`. Pass the same URL as `--base-url` to the recorder. If the API needs another port, set `CASCADEGUARD_API_TARGET` in the Vite shell before startup.

## Walkthrough

| Step | Route | Action and evidence |
| --- | --- | --- |
| Opening | `/` → `/simulate` | Select Operator and Monsoon. Show the modeled corridor map, operating configuration and line loading. |
| 1 | `/simulate` | Select Post-monsoon, S0, Circuit A and Simulate. Open calibrated line probabilities and replay, inspect any similar cases returned, preview the mitigation when verified, then expand incident citations and load the audit record. |
| 2 | `/simulate` | Select Summer and Circuit none, enable the tie-loss control and simulate. Show hydro feasibility and the verified recommendation or unverified status. |
| 3 | `/simulate` | Select Monsoon, S10, Circuit A and clear tie loss and theft-aware mode. Show baseline load loss. |
| 4 | `/simulate` | Keep the identical contingency and enable Theft-aware mode at 3×. Compare prediction, observed simulator loss and remedial verification with step 3. |
| 5 | `/simulate` | Select Post-monsoon, S0 and A+B with theft-aware mode off. Check whether the proposed outcome passed verification. |
| 6 | `/loss-theft` | Choose Loss Analyst. Show the energy split, feeder residual heatmap, ranked leads and reason codes. Open the fairness audit by area and consumer category. |
| 7 | `/results` and `/manage` | Choose Planner for the held-out topology ablation and review both pillar benchmark tables. Open Manager Dashboard, select a synthetic inspection lead, acknowledge it and load its audit record. |

The README values document earlier runs. The walkthrough uses the current backend outputs, and the recorder writes them to `scenario_results.json`.

### Backend rehearsal

These outcomes were checked against the current mitigation and prediction handlers. Use the live values during recording.

| Scenario | Before plan | With selected outcome | Verified | GNN cascade probability |
| --- | ---: | ---: | --- | ---: |
| Post-monsoon S0 Circuit A | 79.08% | 79.08% | No | 0.08% |
| Summer tie loss | 0.00% | 0.00% | Yes | — |
| Monsoon S10 Circuit A | 61.88% | 61.88% | No | 0.05% |
| Monsoon S10 Circuit A with 3× hidden load | 64.18% | 64.18% | No | 0.09% |
| Post-monsoon S0 A+B | 100.00% | 100.00% | No | 0.15% |

The preview toggle is available only when simulator verification passes. For an unverified recommendation, show both values and its verification status. The summer case verified the no-action outcome.

## Recording

In a PowerShell window with package network access, install Playwright and its Chromium runtime. Run the recorder after both servers are available.

```powershell
.\backend\.venv\Scripts\python.exe -m pip install playwright
.\backend\.venv\Scripts\python.exe -m playwright install chromium
.\backend\.venv\Scripts\python.exe scripts/demo_walkthrough.py
```

The recorder checks the role behavior on all four routes before recording, then saves `demo_walkthrough.webm`, screenshots, and scenario outcomes under `docs/p5/demo_media/`.
