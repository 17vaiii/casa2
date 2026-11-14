// src/hooks/useTheftScoring.ts
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { scoreTheftRisk, buildTheftSnapshot, queryKeys } from "@api/client";
import type { TheftSnapshot, TheftScoreResponse, TheftLead } from "@api/types";

export function useTheftScoring() {
  const [leads, setLeads] = useState<TheftLead[]>([]);
  const [lastResult, setLastResult] = useState<TheftScoreResponse | null>(null);

  const mutate = useMutation({
    mutationFn: (payload: TheftSnapshot) => scoreTheftRisk(payload),
    onSuccess: (data) => {
      setLeads(data.leads);
      setLastResult(data);
    },
  });

  const scoreConsumers = (params: {
    readings: TheftSnapshot["readings"];
    history_end: string;
    tamper_events?: TheftSnapshot["tamper_events"];
    feeder_inputs?: TheftSnapshot["feeder_inputs"];
    dt_inputs?: TheftSnapshot["dt_inputs"];
    top_k?: number;
  }) => {
    const snapshot = buildTheftSnapshot(params);
    mutate.mutate(snapshot);
  };

  const runSyntheticInjection = (params: {
    feederId: string;
    theftType: string;
    intensity: number;
    duration: number;
    affected: number;
    startDay: number;
    startDate: string;
  }) => {
    // This would call the backend's synthetic injection endpoint
    // For now, we simulate by calling the theft scoring with generated data
    console.log("Synthetic injection:", params);
    // The actual implementation would use a dedicated endpoint
  };

  return {
    leads,
    lastResult,
    scoreConsumers,
    runSyntheticInjection,
    isLoading: mutate.isPending,
    error: mutate.error,
  };
}