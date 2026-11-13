export type Season = 'monsoon' | 'post_monsoon' | 'summer';
export type OperatorRole = 'Operator' | 'Planner' | 'Loss Analyst';

export interface HealthResponse {
  status: string;
  storage_mode: string;
}

export interface DataRequest {
  request_id?: string;
  snapshot: Record<string, unknown>;
  scenario_ids?: string[];
  options?: Record<string, unknown>;
}

export interface CriticalLine {
  name: string;
  loading_pct: number;
  reason?: string;
}

export interface PredictResponse {
  scenario_id: string;
  predicted_cascade_size: number;
  predicted_load_lost_mw: number;
  load_loss_conformal_interval: [number, number];
  has_cascade_prob: number;
  line_failure_probabilities: Record<string, number>;
  critical_lines: CriticalLine[];
  confidence: { conformal_coverage: number; temperature: number };
  model_version: string;
}

export interface ScreenResponse {
  ranked: Array<{
    contingency: number[];
    cascade_size: number;
    load_lost_mw: number;
    has_cascade_prob: number;
  }>;
  screened: number;
  top_k: number;
}

export interface TripStep {
  iteration: number;
  line_idx: number;
  name: string;
  reason: string;
  loading_pct?: number;
}

export interface Citation {
  source?: string;
  title?: string;
  excerpt?: string;
  [key: string]: unknown;
}

export interface SimilarCase {
  case_id: string;
  outcome?: string;
  similarity?: number;
  [key: string]: unknown;
}

export interface MitigateResponse {
  season: Season;
  event: { lines: number[]; tie_loss: boolean; label: string };
  stage: 'verified' | 'unverified' | 'unmitigable' | 'no_action_needed';
  before: {
    total_lost_mw: number;
    load_lost_pct: number;
    cascade: boolean;
    ufls_mw: number;
    verified: boolean;
    trip_sequence: TripStep[];
    critical_lines: CriticalLine[];
  };
  recommendation: {
    actions: {
      hydro_mw?: number;
      tie_mw?: number;
      shed_mw?: Record<string, number>;
      switch_lines?: number[];
    };
    verified: boolean;
    total_lost_mw: number;
    load_lost_pct: number;
    max_loading_pct: number;
    hydro_mw: number;
    tie_mw: number;
    n_actions: number;
  };
  action_text: string[];
  hydro_bounds: {
    base_mw: number;
    min_mw: number;
    max_mw: number;
    ramp_mw_per_min: number;
    daily_energy_mwh: number;
  };
  hidden_load_mw: number;
  requires_operator_approval: true;
  advisory: string;
  audit_id: string;
  similar?: SimilarCase[];
  brief?: {
    mode: string;
    brief: string;
    citations: Citation[];
    warnings: string[];
  };
}

export interface ReasonCode {
  code: string;
  text: string;
  kind: 'supporting' | 'contradicting';
}

export interface TheftLead {
  rank: number;
  consumer_id?: string;
  consumer_ref: string;
  feeder_id: string;
  consumer_type: 'residential' | 'commercial' | 'small_industrial';
  score: number;
  score_interval: [number, number];
  confidence: 'high' | 'medium' | 'low';
  reason_codes: ReasonCode[];
  summary: string;
  similar_cases: SimilarCase[];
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

export interface AuditRequest {
  recommendation_id?: string;
  kind: string;
  payload: Record<string, unknown>;
}

export interface VerificationPayload {
  status: 'acknowledged' | 'verified' | 'rejected' | 'reviewed';
  operator_role: OperatorRole;
  notes?: string;
}
