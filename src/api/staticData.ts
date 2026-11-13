import { useQuery } from '@tanstack/react-query';
import type { TheftLead } from '../types/api';

export interface FeederHeatmapRow {
  node_id: string;
  [weekCol: string]: string | number;
}

export interface SubstationNtlRow {
  substation: string;
  est_ntl_ratio: number;
  true_ntl_ratio: number;
}

export interface FeederBalanceRow {
  node_id: string;
  z: number;
  change_pct: number;
  flagged: boolean;
  substation?: string;
}

export interface InspectionStrategyRow {
  strategy: string;
  visits: number;
  recovered_kwh: number;
  hits: number;
}

export interface StaticInspectionLead extends Partial<TheftLead> {
  rank: number;
  lead_id?: string;
  consumer_ref?: string;
  feeder_id?: string;
  consumer_type?: 'residential' | 'commercial' | 'small_industrial';
  score: number;
  score_interval?: [number, number];
  confidence: 'high' | 'medium' | 'low';
  reason_codes?: TheftLead['reason_codes'];
  similar_cases?: TheftLead['similar_cases'];
}

export interface TheftMetricsJson {
  technical_loss?: {
    split_recent?: {
      metered_pct?: number;
      technical_loss_pct?: number;
      unexplained_residual_pct?: number;
      corridor_tx_loss_pct?: number;
      feeder_input_mwh?: number;
    };
  };
  fairness?: {
    threshold?: number;
    fpr_by_group?: Record<string, number>;
  };
  fusion?: Record<string, number | string>;
}

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    throw new Error(`Failed to load static artifact ${path} (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const useFeederHeatmap = () =>
  useQuery({
    queryKey: ['static', 'feeder_residual_heatmap'],
    queryFn: () => fetchJson<FeederHeatmapRow[]>('/data/feeder_residual_heatmap.json'),
    staleTime: Infinity,
  });

export const useSubstationNtl = () =>
  useQuery({
    queryKey: ['static', 'ntl_ratio_by_substation'],
    queryFn: () => fetchJson<SubstationNtlRow[]>('/data/ntl_ratio_by_substation.json'),
    staleTime: Infinity,
  });

export const useFeederBalance = () =>
  useQuery({
    queryKey: ['static', 'feeder_balance_summary'],
    queryFn: () => fetchJson<FeederBalanceRow[]>('/data/feeder_balance_summary.json'),
    staleTime: Infinity,
  });

export const useInspectionStrategies = () =>
  useQuery({
    queryKey: ['static', 'inspection_strategies'],
    queryFn: () => fetchJson<InspectionStrategyRow[]>('/data/inspection_strategies.json'),
    staleTime: Infinity,
  });

export const useStaticInspectionLeads = () =>
  useQuery({
    queryKey: ['static', 'inspection_leads'],
    queryFn: async () => {
      const raw = await fetchJson<StaticInspectionLead[] | { leads: StaticInspectionLead[] }>(
        '/data/inspection_leads.json'
      );
      return Array.isArray(raw) ? raw : raw.leads ?? [];
    },
    staleTime: Infinity,
  });

export const useTheftMetrics = () =>
  useQuery({
    queryKey: ['static', 'theft_metrics'],
    queryFn: () => fetchJson<TheftMetricsJson>('/data/theft_metrics.json'),
    staleTime: Infinity,
  });
