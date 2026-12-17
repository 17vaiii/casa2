# CascadeGuard Frontend

Modern React/TypeScript frontend for the CascadeGuard grid intelligence platform.

See [validation and benchmark regeneration](docs/validation.md) for the matched simulation study,
model evaluation, CSV exports and the post-monsoon discrepancy.

## Quick Start

### Prerequisites
- Node.js 20+
- Running CascadeGuard backend (FastAPI on port 8000)

### Development

```bash
# Install dependencies
npm install

# Start dev server (proxies /api to localhost:8000)
npm run dev

# Open http://localhost:3000
```

### Production Build

```bash
npm run build
npm run preview
```

### Docker

```bash
# Build image
docker build -t cascadeguard-frontend .

# Run with backend (requires backend network)
docker run -p 3000:3000 --network cascadeguard_default cascadeguard-frontend
```

## Architecture

```
src/
├── api/              # TypeScript types & API client
│   ├── types.ts      # All request/response interfaces
│   ├── client.ts     # Typed fetch wrapper + TanStack Query keys
│   └── index.ts
├── components/
│   ├── map/          # MapLibre GL corridor map
│   ├── charts/       # Plotly.js charts
│   ├── forms/        # Simulation & injection forms
│   ├── panels/       # Result panels (recommendations, briefs)
│   ├── ui/           # Reusable UI primitives
│   └── layout/       # Sidebar, Header, PageLayout
├── pages/            # Four main views
│   ├── SimulationControlCenter.tsx
│   ├── ManagerDashboard.tsx
│   ├── LossTheftAnalytics.tsx
│   └── ResultsBenchmarks.tsx
├── hooks/            # Custom React hooks
├── context/          # Role & Theme providers
├── styles/           # CSS design system
├── App.tsx           # Router + providers
└── main.tsx          # Entry point
```

## Integration with Backend

The frontend connects to the existing FastAPI backend at `http://localhost:8000`:

| Frontend Feature | Backend Endpoint |
|-----------------|------------------|
| Cascade prediction | `POST /api/predict` |
| N-k screening | `POST /api/screen` |
| Verified mitigation | `POST /api/mitigate` |
| Theft scoring | `POST /api/theft-score` |
| Audit log | `POST/GET /api/audit/*` |
| Health check | `GET /health` |

Static data artifacts (Parquet → JSON) are served from `/data/`:
- `feeder_residual_heatmap.json`
- `ntl_ratio_by_substation.json`
- `feeder_balance_summary.json`
- `inspection_strategies.json`
- `mitigation_results.json`
- `theft_aware_mitigation.json`
- `theft_metrics.json`
- `mitigation_metrics.json`
- `cascade_ml_metrics.json`
- `inspection_leads.json`

## Views

### 1. Simulation Control Center (`/simulate`)
- Map-first corridor visualization
- Contingency selection (section, circuit, tie loss)
- Real-time cascade simulation with timeline
- Verified mitigation with apply toggle
- AI incident brief with citations
- Theft-aware mode toggle
- Synthetic theft injection lab

### 2. Manager Dashboard (`/manage`)
- Executive KPI overview
- Map with grid resilience / loss-theft layers
- Feeder anomaly analytics
- Field inspection lead review
- Acknowledgment workflow

### 3. Loss & Theft Analytics (`/loss-theft`)
- Technical vs non-technical loss split
- Feeder residual heatmap (week × feeder)
- Hidden load by substation
- Ranked inspection leads with reason codes
- Inspection strategy comparison
- Fairness audit (FPR by group)

### 4. Results & Benchmarks (`/results`)
- Mitigation performance by season
- Warm start speedup metrics
- Theft-aware vs SCADA comparison
- Theft model PR-AUC, ECE, conformal coverage
- Cascade GNN metrics

## Design System

Dark-mode only with custom CSS variables:
- `--bg-main`: #060b13
- `--accent-cyan`: #38bdf8
- `--accent-indigo`: #6366f1
- `--accent-emerald`: #10b981
- Fonts: Plus Jakarta Sans (UI), JetBrains Mono (data)

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_BASE` | `http://localhost:8000` | Backend API base URL |

## Testing Scenarios

Verify against `docs/p5/demo.md`:

1. **Post-monsoon, S0 Circuit A** → 100% → 0%, "Raise import ~44 MW", PASSED
2. **Summer, Tie loss** → ~43% → ~30%, Hydro +80 MW, Shed 123 MW
3. **Monsoon, S10 Circuit A (baseline)** → 0% loss, no action
4. **Monsoon, S10 Circuit A, Theft-aware (3)** → 100% → 0%, Raise import ~18 MW, GNN prob 0.97
5. **Post-monsoon, S0 A+B** → 100% → 100%, FAILED (unmitigable)
6. **Loss & Theft tab** → Heatmap, pie chart, leads table
7. **Results tab** → Both pillar tables from static JSON

## Adding to Existing docker-compose.yml

```yaml
services:
  frontend:
    profiles: ["local-platform"]
    build:
      context: ./casa2
      dockerfile: Dockerfile
    ports:
      - "127.0.0.1:3000:3000"
    depends_on:
      - api
    networks:
      - default
```

Then run:
```bash
docker compose --profile local-platform up --build -d frontend
```

Access at http://localhost:3000 (proxies API to backend).
