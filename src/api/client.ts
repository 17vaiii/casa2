// src/api/client.ts
// CASCADEGUARD Frontend API Client - Typed fetch wrapper

import type {
  DataRequest,
  PredictResponse,
  ScreenResponse,
  MitigateResponse,
  TheftScoreResponse,
  TheftSnapshot,
  GridSnapshot,
  AuditRequest,
  VerificationRequest,
  AuditCreated,
  AuditRecord,
  HealthResponse,
  InspectionStrategyRow,
  TheftMetrics,
  StressSettings,
  StressResponse,
} from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

export const compareStress = (settings: StressSettings) =>
  request<StressResponse>("/api/stress-compare", {
    method: "POST",
    body: JSON.stringify(settings),
  });

class APIError extends Error {
  constructor(
    public status: number,
    public detail: unknown
  ) {
    super(typeof detail === "string" ? detail : JSON.stringify(detail));
    this.name = "APIError";
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
    ...options,
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ detail: res.statusText }));
    throw new APIError(res.status, error.detail || `Request failed (HTTP ${res.status})`);
  }

  return res.json();
}

export { APIError };

// Health
export const health = () => request<HealthResponse>("/health");

// Cascade Prediction
export const predictCascade = (snapshot: Record<string, unknown>) =>
  request<PredictResponse>("/api/predict", {
    method: "POST",
    body: JSON.stringify({ snapshot } satisfies DataRequest),
  });

export const screenContingencies = (
  snapshot: Record<string, unknown>,
  options: { candidate_trips?: number[][]; top_k?: number; k?: number; max_candidates?: number } = {}
) =>
  request<ScreenResponse>("/api/screen", {
    method: "POST",
    body: JSON.stringify({ snapshot, options } satisfies DataRequest),
  });

// Verified Mitigation
export const planMitigation = (
  snapshot: GridSnapshot,
  options: { brief?: boolean } = {}
) =>
  request<MitigateResponse>("/api/mitigate", {
    method: "POST",
    body: JSON.stringify({ snapshot, options } satisfies DataRequest),
  });

// Theft Scoring
export const scoreTheftRisk = (payload: TheftSnapshot) =>
  request<TheftScoreResponse>("/api/theft-score", {
    method: "POST",
    body: JSON.stringify({ snapshot: payload } satisfies DataRequest),
  });

// Audit Log
export const createRecommendationAudit = (auditRequest: AuditRequest) =>
  request<AuditCreated>("/api/audit/recommendations", {
    method: "POST",
    body: JSON.stringify(auditRequest),
  });

export const verifyRecommendation = (auditId: string, verification: VerificationRequest) =>
  request<AuditRecord>(`/api/audit/recommendations/${auditId}/verification`, {
    method: "POST",
    body: JSON.stringify(verification),
  });

export const getRecommendationAudit = (auditId: string) =>
  request<AuditRecord>(`/api/audit/recommendations/${auditId}`);

// Static Data Loaders (from /public/data/)
const DATA_BASE = "/data";

export async function loadFeederHeatmap() {
  const res = await fetch(`${DATA_BASE}/feeder_residual_heatmap.json`);
  return res.json();
}

export async function loadNTLRatios() {
  const res = await fetch(`${DATA_BASE}/ntl_ratio_by_substation.json`);
  return res.json();
}

export async function loadFeederBalanceSummary() {
  const res = await fetch(`${DATA_BASE}/feeder_balance_summary.json`);
  return res.json();
}

export async function loadInspectionStrategies(): Promise<InspectionStrategyRow[]> {
  const res = await fetch(`${DATA_BASE}/inspection_strategies.json`);
  return res.json();
}

export async function loadMitigationResults() {
  const res = await fetch(`${DATA_BASE}/mitigation_results.json`);
  return res.json();
}

export async function loadTheftAwareMitigation() {
  const res = await fetch(`${DATA_BASE}/theft_aware_mitigation.json`);
  return res.json();
}

export async function loadTheftMetrics(): Promise<TheftMetrics> {
  const res = await fetch(`${DATA_BASE}/theft_metrics.json`);
  return res.json();
}

export async function loadMitigationMetrics() {
  const res = await fetch(`${DATA_BASE}/mitigation_metrics.json`);
  return res.json();
}

export async function loadCascadeMLMetrics() {
  const res = await fetch(`${DATA_BASE}/cascade_ml_metrics.json`);
  return res.json();
}

export async function loadInspectionLeads() {
  const res = await fetch(`${DATA_BASE}/inspection_leads.json`);
  return res.json();
}

// Convenience Builders
export function buildGridSnapshot(params: {
  season: "monsoon" | "post_monsoon" | "summer";
  lines?: number[];
  tie_loss?: boolean;
  theft_aware?: boolean;
  intensity?: number;
}): GridSnapshot {
  return {
    season: params.season,
    lines: params.lines ?? [],
    tie_loss: params.tie_loss ?? false,
    theft_aware: params.theft_aware ?? false,
    intensity: params.intensity ?? 3.0,
  };
}

export function buildTheftSnapshot(params: {
  readings: TheftSnapshot["readings"];
  history_end: string;
  tamper_events?: TheftSnapshot["tamper_events"];
  feeder_inputs?: TheftSnapshot["feeder_inputs"];
  dt_inputs?: TheftSnapshot["dt_inputs"];
  top_k?: number;
}): TheftSnapshot {
  return {
    readings: params.readings,
    history_end: params.history_end,
    tamper_events: params.tamper_events,
    feeder_inputs: params.feeder_inputs,
    dt_inputs: params.dt_inputs,
    top_k: params.top_k ?? 20,
  };
}

// TanStack Query Keys
export const queryKeys = {
  health: ["health"] as const,
  predict: (snapshot: GridSnapshot) => ["predict", snapshot] as const,
  screen: (snapshot: GridSnapshot, options: Record<string, unknown>) => ["screen", snapshot, options] as const,
  mitigate: (snapshot: GridSnapshot) => ["mitigate", snapshot] as const,
  theftScore: (snapshot: TheftSnapshot) => ["theft-score", snapshot] as const,
  audit: (auditId: string) => ["audit", auditId] as const,
  // Static data
  feederHeatmap: ["data", "feeder-heatmap"] as const,
  ntlRatios: ["data", "ntl-ratios"] as const,
  feederBalance: ["data", "feeder-balance"] as const,
  inspectionStrategies: ["data", "inspection-strategies"] as const,
  mitigationResults: ["data", "mitigation-results"] as const,
  theftAwareMitigation: ["data", "theft-aware-mitigation"] as const,
  theftMetrics: ["data", "theft-metrics"] as const,
  mitigationMetrics: ["data", "mitigation-metrics"] as const,
  cascadeMLMetrics: ["data", "cascade-ml-metrics"] as const,
  inspectionLeads: ["data", "inspection-leads"] as const,
};
