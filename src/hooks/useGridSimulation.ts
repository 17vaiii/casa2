import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { planMitigation, predictCascade, screenContingencies } from "@api/client";
import type { CorridorSection, GridSnapshot, MitigateResponse, Season } from "@api/types";

interface GraphSnapshot {
  demand_mw: number;
  hydro_mw: number;
  tie_mw: number;
  line_ids: number[];
  pre_line_loading_pct: number[];
  [field: string]: unknown;
}

function useArtifact<T>(name: string) {
  return useQuery({
    queryKey: ["artifact", name],
    queryFn: async (): Promise<T> => {
      const response = await fetch(`/data/${name}.json`);
      if (!response.ok) throw new Error(`Cannot load ${name} (${response.status})`);
      return response.json();
    },
    staleTime: Infinity,
  });
}

export const useCorridorSections = () => useArtifact<CorridorSection[]>("corridor_sections").data ?? [];
export const useGridSnapshots = () => useArtifact<Record<Season, Record<string, GraphSnapshot>>>("grid_snapshots");

export function useGridSimulation() {
  const queryClient = useQueryClient();
  const [config, setConfig] = useState<GridSnapshot | null>(null);
  const [timelineEvent, setTimelineEvent] = useState(0);
  const mitigation = useMutation({
    mutationFn: (snapshot: GridSnapshot) => planMitigation(snapshot, { brief: true }),
    onSuccess: (result: MitigateResponse) => queryClient.setQueryData(["latest-simulation"], result),
  });
  const prediction = useMutation({ mutationFn: predictCascade });
  const screening = useMutation({
    mutationFn: ({ snapshot, k }: { snapshot: GraphSnapshot; k: number }) =>
      screenContingencies(snapshot, { k, max_candidates: 75 }),
  });
  const comparison = useMutation({
    mutationFn: async (snapshot: GridSnapshot) => {
      const baseline = await planMitigation({ ...snapshot, theft_aware: false });
      const theftAware = await planMitigation({ ...snapshot, theft_aware: true });
      return { baseline, theftAware };
    },
  });

  function runSimulation(snapshot: GridSnapshot, graph?: GraphSnapshot) {
    setConfig(snapshot);
    setTimelineEvent(0);
    comparison.reset();
    prediction.reset();
    mitigation.mutate(snapshot);
    if (graph && !snapshot.tie_loss) {
      prediction.mutate({ ...graph, initial_trips: snapshot.lines });
    }
  }

  function resetScenario() {
    setConfig(null);
    setTimelineEvent(0);
    mitigation.reset();
    prediction.reset();
    screening.reset();
    comparison.reset();
    queryClient.removeQueries({ queryKey: ["latest-simulation"], exact: true });
  }

  return {
    config, timelineEvent, setTimelineEvent, runSimulation, resetScenario,
    result: mitigation.data,
    prediction: prediction.data,
    predictionError: prediction.error,
    screening,
    comparison,
    isLoading: mitigation.isPending || prediction.isPending || comparison.isPending || screening.isPending,
    error: mitigation.error,
  };
}
