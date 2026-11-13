import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  AuditRequest,
  DataRequest,
  HealthResponse,
  MitigateResponse,
  PredictResponse,
  ScreenResponse,
  TheftScoreResponse,
  VerificationPayload,
} from '../types/api';

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => res.statusText);
    throw new Error(`API ${res.status} on ${path}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const useHealth = () =>
  useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<HealthResponse>('/health'),
    refetchInterval: 30_000,
  });

export const usePredict = () =>
  useMutation({
    mutationFn: (body: DataRequest) =>
      apiFetch<PredictResponse>('/api/predict', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });

export const useScreen = () =>
  useMutation({
    mutationFn: (body: DataRequest) =>
      apiFetch<ScreenResponse>('/api/screen', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });

export const useMitigate = () =>
  useMutation({
    mutationFn: (body: DataRequest) =>
      apiFetch<MitigateResponse>('/api/mitigate', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });

export const useTheftScore = () =>
  useMutation({
    mutationFn: (body: DataRequest) =>
      apiFetch<TheftScoreResponse>('/api/theft-score', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });

export const useLogRecommendation = () =>
  useMutation({
    mutationFn: (body: AuditRequest) =>
      apiFetch<{ audit_id: string }>('/api/audit/recommendations', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });

export const useVerifyAudit = () =>
  useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: VerificationPayload }) =>
      apiFetch<Record<string, unknown>>(`/api/audit/recommendations/${id}/verification`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
  });

export const useAuditRecord = (id?: string) =>
  useQuery({
    queryKey: ['audit', id],
    queryFn: () => apiFetch<Record<string, unknown>>(`/api/audit/recommendations/${id}`),
    enabled: Boolean(id),
  });
