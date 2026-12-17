// src/api/types.ts
// CASCADEGUARD Frontend API Types - Matches backend contracts/openapi.yaml

export type Season = "monsoon" | "post_monsoon" | "summer";

export interface StressSettings {
  season: Season;
  demand: number;
  rating: number;
  intensity: number;
  section: number;
  circuit: "A" | "B" | "Both" | "Tie";
}

export interface StressActions {
  tie_delta_mw: number;
  shed_mw: Record<string, number>;
  open_lines: number[];
  caps_off: string[];
}

type PlanFields = {
  loading: number | null;
  replay_loading: number | null;
  approved: boolean;
  actions: StressActions;
  trips: {iteration: number; line: number; reason: string; loading_pct: number | null}[];
  ok: boolean;
  mw: number;
  ufls_mw: number;
  cascade: boolean;
};

export type StressResponse = {
  [K in keyof PlanFields as `${"meter" | "aware"}_${K}`]: PlanFields[K];
} & {
  result: "aware_only" | "meter_only" | "aware_lower" | "meter_lower" | "tie" | "neither" | "invalid_start";
  event: string;
  metered_mw: number;
  hidden_mw: number;
  estimated_mw: number;
  actual_loading: number | null;
  saved_mw: number;
};

export interface GridSnapshot {
  season: Season;
  lines?: number[];
  tie_loss?: boolean;
  theft_aware?: boolean;
  intensity?: number;
}

export interface TheftSnapshot {
  readings: Array<{
    timestamp: string;
    consumer_id: string;
    feeder_id: string;
    consumer_type: "residential" | "commercial" | "small_industrial";
    metered_kwh: number;
    dt_id?: string;
  }>;
  history_end: string;
  tamper_events?: Array<{
    consumer_id: string;
    timestamp: string;
    event_type: string;
  }>;
  feeder_inputs?: Array<{
    timestamp: string;
    feeder_id: string;
    input_kwh: number;
  }>;
  dt_inputs?: Array<{
    timestamp: string;
    dt_id: string;
    input_kwh: number;
  }>;
  top_k?: number;
}

export interface DataRequest {
  request_id?: string | null;
  snapshot: GridSnapshot | TheftSnapshot | Record<string, unknown>;
  scenario_ids?: string[];
  options?: Record<string, unknown>;
}

export interface AuditRequest {
  recommendation: Record<string, unknown> | unknown[] | string;
  data_refs?: string[];
  data_fingerprint?: string | null;
}

export interface VerificationRequest {
  verified: boolean;
  outcome: string;
  details?: Record<string, unknown>;
}

export interface HealthResponse {
  status: string;
  storage_mode: string;
}

export interface PredictResponse {
  scenario_id: string;
  predicted_cascade_size: number;
  predicted_load_lost_mw: number;
  load_loss_conformal_interval: [number, number];
  has_cascade_prob: number;
  line_failure_probabilities: Record<string, number>;
  critical_lines: Array<{
    line_index: number;
    name?: string;
    attribution_score: number;
    failure_probability: number;
    mask_weight: number;
  }>;
  confidence: {
    conformal_coverage: number;
    temperature: number;
  };
  model_version: string;
}

export interface ScreenResponse {
  top_contingencies: Array<{
    trips: number[];
    risk_score: number;
    predicted_cascade_size: number;
    predicted_load_loss_mw: number;
    has_cascade_prob: number;
  }>;
  total_screened: number;
  elapsed_seconds: number;
  throughput_per_sec: number;
}

export interface MitigateResponse {
  retrieved_case_ids: string[];
  season: "monsoon" | "post_monsoon" | "summer";
  event: {
    lines: number[];
    tie_loss: boolean;
    label: string;
  };
  stage: string;
  verification_status?: string;
  before: {
    total_lost_mw: number;
    load_lost_pct: number;
    max_loading_pct?: number | null;
    cascade: boolean;
    ufls_mw: number;
    verified: boolean;
    trip_sequence: Array<{
      iteration: number;
      line?: number;
      line_idx?: number;
      name: string;
      reason: string;
      loading_pct?: number | null;
    }>;
    critical_lines: Array<{
      line: number;
      name: string;
      loading_pct: number;
    }>;
  };
  recommendation: {
    actions: {
      tie_delta_mw?: number;
      shed_mw?: Record<string, number>;
      open_lines?: number[];
      caps_off?: string[];
      hydro_mw?: number;
      tie_mw?: number;
      switch_lines?: number[];
    };
    verified: boolean;
    total_lost_mw: number;
    load_lost_pct: number;
    max_loading_pct: number | null;
    hydro_mw: number;
    tie_mw: number;
    n_actions: number;
  };
  action_text: string[];
  hydro_bounds: {
    base_mw: number;
    min_mw: number;
    max_mw: number;
    ramp_limit_mw: number;
    energy_cap_mw: number;
    limited_by_up?: string | null;
    limited_by_down?: string | null;
    ramp_up_allowed?: boolean;
  };
  hidden_load_mw: number;
  requires_operator_approval: true;
  advisory: string;
  audit_id: string;
  brief?: {
    mode: string;
    brief: string;
    citations: Array<{
      n: number;
      title: string;
      section: string;
      status: string;
      cited: boolean;
    }>;
    warnings: string[];
  };
}

export interface TheftLead {
  rank: number;
  consumer_id: string;
  consumer_ref: string;
  feeder_id: string;
  consumer_type: "residential" | "commercial" | "small_industrial";
  score: number;
  score_interval: [number, number];
  confidence: "high" | "medium" | "low";
  reason_codes: Array<{
    code: string;
    text: string;
    kind: "supporting" | "contradicting";
  }>;
  summary: string;
  similar_cases: Array<{
    case_id: string;
    outcome: string;
    similarity: number;
  }>;
}

export interface TheftScoreResponse {
  leads: TheftLead[];
  n_scored: number;
  model_version: string;
  warnings: string[];
  requires_human_inspection: true;
  disclaimer: string;
  audit_id: string;
}

export interface AuditCreated {
  audit_id: string;
  created_at: string;
  verification: VerificationRequest | null;
  data_fingerprint: string;
}

export interface AuditRecord extends AuditCreated {
  recommendation: Record<string, unknown> | unknown[] | string;
  data_refs: string[];
}

// Static Data Artifact Types
export interface FeederHeatmapRow {
  node_id: string;
  [week: string]: number | string;
}

export interface NTLRatioRow {
  substation: string;
  est_ntl_ratio: number;
  true_ntl_ratio: number;
}

export interface FeederBalanceRow {
  node_id: string;
  z: number;
  change_pct: number;
  recent_pct?: number;
  substation?: string;
  flagged: boolean;
}

export interface InspectionStrategyRow {
  strategy: string;
  visits: number;
  hits: number;
  precision?: number;
  network_leads?: number;
  recovered_kwh: number;
  recovered_kwh_per_visit?: number;
  travel_km?: number;
  net_value_inr?: number;
}

export interface MitigationResultRow {
  event: string;
  season: string;
  before_lost_pct: number;
  greedy_lost_pct: number;
  opt_lost_pct: number;
  lines: number[];
  tie_loss: boolean;
  before_lost_mw: number;
  opt_lost_mw: number;
  k: number;
  opt_stage: string;
  needs_mitigation: boolean;
}

export interface TheftAwareMitigationRow {
  event: string;
  season: string;
  scada_verified_on_truth: boolean;
  aware_verified_on_truth: boolean;
  no_action_verified_on_truth: boolean;
  true_hidden_mw: number;
}

export interface TheftMetrics {
  technical_loss: {
    split_recent: {
      input_mwh: number;
      metered_mwh: number;
      technical_loss_pct_est: number;
      technical_loss_pct_true: number;
      ntl_pct_est: number;
    };
    split_history: { ntl_pct_est: number };
    corridor: { transmission_loss_pct: number };
  };
  consumer_models_test?: {
    fusion?: {
      n: number;
      positives: number;
      k: number;
      auroc: number;
      pr_auc: number;
      precision_at_k: number;
      recall_at_k: number;
    };
  };
  calibration?: {
    ece_fusion_calibrated?: number;
    conformal_coverage_test?: number;
  };
  fairness: {
    k?: number;
    threshold?: number;
    operating_points: {
      top_k?: {
        by_group: Array<{
          group_by: string;
          group: string;
          n: number;
          positives: number;
          flag_rate: number;
          fpr: number;
          precision: number | null;
        }>;
      };
      threshold: {
        by_group: Array<{
          group_by: string;
          group: string;
          n: number;
          positives: number;
          flag_rate: number;
          fpr: number;
          precision: number | null;
        }>;
        fpr_disparity_ratio: Record<string, number>;
      };
    };
  };
  fusion?: { pr_auc: number; ece: number; conformal_coverage: number };
}

export interface MitigationMetrics {
  mitigation: Array<{
    season: string;
    events: number;
    needing_mitigation: number;
    before_mean_lost_pct: number;
    greedy_mean_lost_pct: number;
    opt_mean_lost_pct: number;
    opt_pass_rate: number;
  }>;
  cases: number;
  generated_utc: string;
  api_controls: number;
  theft_aware_mitigation: {
    events: number;
    scada_plans_verified_on_truth: number;
    aware_plans_verified_on_truth: number;
    events_needing_mitigation_on_truth: number;
  };
}

export interface CascadeMLMetrics {
  test_auc: number;
  conformal_coverage: number;
  temperature: number;
}

// Grid Topology Constants
export const SUBSTATIONS: Record<string, number> = {
  SHARAVATHI: 0,
  SHIMOGA: 110,
  SIRA_KBCROSS: 215,
  NELAMANGALA: 320,
  PEENYA: 361,
};

export const CORRIDOR_COORDS: Record<string, [number, number]> = {
  SHARAVATHI: [14.1704, 74.8388],
  SHIMOGA: [13.9299, 75.5681],
  SIRA_KBCROSS: [13.7412, 76.9049],
  NELAMANGALA: [13.0983, 77.3939],
  PEENYA: [13.0213, 77.5283],
};

export const SEASON_LABELS: Record<Season, string> = {
  monsoon: "🌧️ Monsoon (High Hydro · 900 MW)",
  post_monsoon: "🍂 Post-Monsoon (Moderate · 600 MW)",
  summer: "☀️ Summer (Peak Demand · 350 MW)",
};

export const SEASON_HYDRO_MW: Record<Season, number> = {
  monsoon: 900,
  post_monsoon: 600,
  summer: 350,
};

export const SEASON_LOAD_FACTOR: Record<Season, number> = {
  monsoon: 0.85,
  post_monsoon: 0.95,
  summer: 1.15,
};

export const THEFT_TYPES = {
  "Meter bypass": "meter_bypass",
  "Meter stop": "meter_stop",
  "Night-time tapping": "night_tapping",
  "Direct hooking": "hooking",
  "Temporary tampering": "temporary_tampering",
} as const;

export type TheftType = typeof THEFT_TYPES[keyof typeof THEFT_TYPES];

// Corridor Section type for map
export interface CorridorSection {
  section: number;
  km_from: number;
  km_to: number;
  line_a: number;
  line_b: number;
  name: string;
}

export interface LineLoading {
  line_id: number;
  loading_pct: number | null;
  in_service: boolean;
}
