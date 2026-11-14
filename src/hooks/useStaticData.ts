// src/hooks/useStaticData.ts
import { useQuery } from "@tanstack/react-query";
import {
  loadFeederHeatmap,
  loadNTLRatios,
  loadFeederBalanceSummary,
  loadInspectionStrategies,
  loadMitigationResults,
  loadTheftAwareMitigation,
  loadTheftMetrics,
  loadMitigationMetrics,
  loadCascadeMLMetrics,
  loadInspectionLeads,
  queryKeys,
} from "@api/client";
import type {
  FeederHeatmapRow,
  NTLRatioRow,
  FeederBalanceRow,
  InspectionStrategyRow,
  MitigationResultRow,
  TheftAwareMitigationRow,
  TheftMetrics,
  MitigationMetrics,
  CascadeMLMetrics,
} from "@api/types";

export function useFeederHeatmap() {
  return useQuery({ queryKey: queryKeys.feederHeatmap, queryFn: loadFeederHeatmap });
}

export function useNTLRatios() {
  return useQuery({ queryKey: queryKeys.ntlRatios, queryFn: loadNTLRatios });
}

export function useFeederBalanceSummary() {
  return useQuery({ queryKey: queryKeys.feederBalance, queryFn: loadFeederBalanceSummary });
}

export function useInspectionStrategies() {
  return useQuery({ queryKey: queryKeys.inspectionStrategies, queryFn: loadInspectionStrategies });
}

export function useMitigationResults() {
  return useQuery({ queryKey: queryKeys.mitigationResults, queryFn: loadMitigationResults });
}

export function useTheftAwareMitigation() {
  return useQuery({ queryKey: queryKeys.theftAwareMitigation, queryFn: loadTheftAwareMitigation });
}

export function useTheftMetrics() {
  return useQuery({ queryKey: queryKeys.theftMetrics, queryFn: loadTheftMetrics });
}

export function useMitigationMetrics() {
  return useQuery({ queryKey: queryKeys.mitigationMetrics, queryFn: loadMitigationMetrics });
}

export function useCascadeMLMetrics() {
  return useQuery({ queryKey: queryKeys.cascadeMLMetrics, queryFn: loadCascadeMLMetrics });
}

export function useInspectionLeads() {
  return useQuery({ queryKey: queryKeys.inspectionLeads, queryFn: loadInspectionLeads });
}

// Typed selectors
export function useFeederHeatmapData(): FeederHeatmapRow[] | undefined {
  return useFeederHeatmap().data;
}

export function useNTLRatiosData(): NTLRatioRow[] | undefined {
  return useNTLRatios().data;
}

export function useFeederBalanceData(): FeederBalanceRow[] | undefined {
  return useFeederBalanceSummary().data;
}

export function useInspectionStrategiesData(): InspectionStrategyRow[] | undefined {
  return useInspectionStrategies().data;
}

export function useMitigationResultsData(): MitigationResultRow[] | undefined {
  return useMitigationResults().data;
}

export function useTheftAwareMitigationData(): TheftAwareMitigationRow[] | undefined {
  return useTheftAwareMitigation().data;
}

export function useTheftMetricsData(): TheftMetrics | undefined {
  return useTheftMetrics().data;
}

export function useMitigationMetricsData(): MitigationMetrics | undefined {
  return useMitigationMetrics().data;
}

export function useCascadeMLMetricsData(): CascadeMLMetrics | undefined {
  return useCascadeMLMetrics().data;
}

export function useInspectionLeadsData(): any[] | undefined {
  return useInspectionLeads().data;
}