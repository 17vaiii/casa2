import { useQuery } from '@tanstack/react-query';

export interface MitigationSeasonSummary {
  season: string;
  events: number;
  need_action: number;
  no_action_pct: number;
  greedy_pct: number;
  optimizer_pct: number;
  verified_pct: number;
}

export interface MitigationMetricsJson {
  mitigation?: MitigationSeasonSummary[];
  retrieval?: {
    warm_start?: {
      speedup_x?: number;
      warm_pass_rate?: number;
      cold_pass_rate?: number;
      mean_solve_ms_warm?: number;
      mean_solve_ms_cold?: number;
    };
  };
  theft_aware_mitigation?: {
    scada_verified_pct?: number;
    aware_verified_pct?: number;
    events_evaluated?: number;
  };
}

export interface MitigationStudyRow {
  event: string;
  season: string;
  before_lost_pct: number;
  opt_lost_pct: number;
  opt_stage: string;
}

export interface TheftAwareRow {
  event: string;
  scada_verified: boolean;
  aware_verified: boolean;
}

export interface CascadeMlMetricsJson {
  test_auc?: number;
  conformal_coverage?: number;
  temperature?: number;
  model_version?: string;
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Missing ${path} (${res.status})`);
  return res.json() as Promise<T>;
}

export const useMitigationMetrics = () =>
  useQuery({
    queryKey: ['static', 'mitigation_metrics'],
    queryFn: () => fetchJson<MitigationMetricsJson>('/data/mitigation_metrics.json'),
    staleTime: Infinity,
    retry: false,
  });

export const useMitigationResults = () =>
  useQuery({
    queryKey: ['static', 'mitigation_results'],
    queryFn: () => fetchJson<MitigationStudyRow[]>('/data/mitigation_results.json'),
    staleTime: Infinity,
    retry: false,
  });

export const useTheftAwareMitigation = () =>
  useQuery({
    queryKey: ['static', 'theft_aware_mitigation'],
    queryFn: () => fetchJson<TheftAwareRow[]>('/data/theft_aware_mitigation.json'),
    staleTime: Infinity,
    retry: false,
  });

export const useCascadeMlMetrics = () =>
  useQuery({
    queryKey: ['static', 'cascade_ml_metrics'],
    queryFn: () => fetchJson<CascadeMlMetricsJson>('/data/cascade_ml_metrics.json'),
    staleTime: Infinity,
    retry: false,
  });
