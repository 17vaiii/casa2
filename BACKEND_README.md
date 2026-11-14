# CascadeGuard Backend Migration

This document describes how to run the migrated CASCADEGUARD Python/FastAPI backend with the casa2 React frontend.

## Directory Structure

```
casa2/
├── backend/                    # Python FastAPI backend
│   ├── cascadeguard/          # All Python modules (cascade_ml, mitigation, theft, etc.)
│   ├── data/                  # Model files and processed data
│   │   ├── models/
│   │   │   ├── cascade_gnn.pt
│   │   │   ├── theft/
│   │   │   │   └── theft_bundle.joblib
│   │   │   └── mitigation/
│   │   │       └── cascade_case_library.pkl
│   │   ├── processed/
│   │   ├── root_gnn/
│   │   └── ...
│   ├── main.py                # FastAPI application entry point
│   └── requirements.txt       # Python dependencies
├── src/                       # React frontend (unchanged)
├── public/                    # Static assets
├── package.json
├── vite.config.ts
└── ...
```

## Quick Start

### 1. Set up Python Environment

```bash
cd C:\Users\vaibh\Downloads\projects-ong\oths\casa2\backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

### 2. Run the Backend

```bash
# From the backend directory with venv activated
cd C:\Users\vaibh\Downloads\projects-ong\oths\casa2\backend
.\.venv\Scripts\activate
python main.py
```

The backend will start on http://localhost:8000

### 3. Run the Frontend

```bash
# In a separate terminal
cd C:\Users\vaibh\Downloads\projects-ong\oths\casa2
npm install
npm run dev
```

The frontend will start on http://localhost:3000 and proxy API requests to the backend.

## API Endpoints

The backend exposes the following endpoints (matching the original CASCADEGUARD API):

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check |
| `/api/predict` | POST | GNN cascade prediction |
| `/api/screen` | POST | N-k contingency screening |
| `/api/mitigate` | POST | Verified mitigation planning |
| `/api/theft-score` | POST | Theft detection scoring |
| `/api/audit/recommendations` | POST | Create audit record |
| `/api/audit/recommendations/{id}/verification` | POST | Verify recommendation |
| `/api/audit/recommendations/{id}` | GET | Get audit record |

## Frontend Configuration

The frontend is configured in `vite.config.ts` to proxy `/api` requests to `http://localhost:8000`:

```typescript
server: {
  port: 3000,
  proxy: {
    '/api': {
      target: 'http://localhost:8000',
      changeOrigin: true,
    },
  },
}
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CASCADEGUARD_CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173` | Allowed CORS origins |
| `CASCADEGUARD_AUDIT_DB` | `data/audit/recommendations.sqlite3` | SQLite audit database path |

## Model Files Required

The following model files must be present in `backend/data/models/`:

- `cascade_gnn.pt` - Trained GNN model for cascade prediction
- `theft/theft_bundle.joblib` - Theft detection model bundle
- `mitigation/cascade_case_library.pkl` - Case library for retrieval

## Troubleshooting

### Backend fails to start
- Ensure Python 3.12+ is installed
- Check that all dependencies are installed: `pip install -r requirements.txt`
- Verify model files exist in `backend/data/models/`

### Frontend can't connect to backend
- Ensure backend is running on port 8000
- Check CORS configuration in `main.py`
- Verify vite proxy configuration in `vite.config.ts`

### ML model not found errors
- The endpoints will return 503 with `dependency_not_ready` if models are missing
- Run the training pipeline from the original CASCADEGUARD repo to generate models

## Development Notes

- The backend is a direct copy of the CASCADEGUARD FastAPI service
- All ML modules (cascade_ml, theft, mitigation) are preserved
- The audit system uses SQLite for local persistence
- Frontend API client (`src/api/client.ts`) matches the backend contract