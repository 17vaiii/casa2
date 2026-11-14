// src/hooks/useGridSimulation.ts
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  planMitigation,
  predictCascade,
  screenContingencies,
  buildGridSnapshot,
  queryKeys,
} from "@api/client";
import type { GridSnapshot, MitigateResponse, PredictResponse, ScreenResponse, CorridorSection, LineLoading } from "@api/types";
import { SUBSTATIONS, CORRIDOR_COORDS } from "@api/types";

interface SimulationState {
  result: MitigateResponse | null;
  prediction: PredictResponse | null;
  screening: ScreenResponse | null;
  config: {
    season: string;
    lines: number[];
    depth: number;
    threshold: number;
    tie_loss: boolean;
  } | null;
  timelineEvent: number;
  impactComparison: { baseline: MitigateResponse; theftAware: MitigateResponse } | null;
}

export function useGridSimulation() {
  const qc = useQueryClient();
  const [state, setState] = useState<SimulationState>({
    result: null,
    prediction: null,
    screening: null,
    config: null,
    timelineEvent: 0,
    impactComparison: null,
  });

  const mutateMitigation = useMutation({
    mutationFn: (snapshot: GridSnapshot) => planMitigation(snapshot, { brief: true }),
    onSuccess: (data, snapshot) => {
      setState(s => ({ ...s, result: data }));
      qc.setQueryData(queryKeys.mitigate(snapshot), data);
    },
  });

  const mutatePrediction = useMutation({
    mutationFn: (snapshot: GridSnapshot) => predictCascade(snapshot),
    onSuccess: (data) => setState(s => ({ ...s, prediction: data })),
  });

  const mutateScreening = useMutation({
    mutationFn: ({ snapshot, options }: { snapshot: GridSnapshot; options: { candidate_trips?: number[][]; top_k?: number } }) =>
      screenContingencies(snapshot, options),
    onSuccess: (data) => setState(s => ({ ...s, screening: data })),
  });

  const runSimulation = (
    season: string,
    lines: number[],
    depth: number,
    threshold: number,
    tieLoss: boolean,
    theftAware: boolean,
    intensity: number
  ) => {
    const snapshot = buildGridSnapshot({ season: season as any, lines, tie_loss: tieLoss, theft_aware: theftAware, intensity });
    setState(s => ({ ...s, config: { season, lines, depth, threshold, tie_loss: tieLoss }, timelineEvent: 0 }));
    mutateMitigation.mutate(snapshot);
  };

  const runImpactComparison = (
    season: string,
    lines: number[],
    depth: number,
    threshold: number,
    tieLoss: boolean,
    intensity: number,
    theftCase?: any
  ) => {
    const baseSnapshot = buildGridSnapshot({ season: season as any, lines, tie_loss: tieLoss, theft_aware: false, intensity });
    const awareSnapshot = buildGridSnapshot({ season: season as any, lines, tie_loss: tieLoss, theft_aware: true, intensity });

    planMitigation(baseSnapshot).then(base => {
      planMitigation(awareSnapshot).then(aware => {
        setState(s => ({ ...s, impactComparison: { baseline: base, theftAware: aware } }));
      });
    });
  };

  const resetScenario = () => {
    setState({
      result: null,
      prediction: null,
      screening: null,
      config: null,
      timelineEvent: 0,
      impactComparison: null,
    });
  };

  const setTimelineEvent = (idx: number) => {
    setState(s => ({ ...s, timelineEvent: idx }));
  };

  return {
    ...state,
    runSimulation,
    runImpactComparison,
    resetScenario,
    setTimelineEvent,
    isLoading: mutateMitigation.isPending || mutatePrediction.isPending || mutateScreening.isPending,
    error: mutateMitigation.error || mutatePrediction.error || mutateScreening.error,
  };
}

// Helper: Build corridor sections from static topology
export function useCorridorSections(): CorridorSection[] {
  // This matches the 38 sections from the backend corridor model
  // In practice, this could come from an API endpoint or static config
  const sections: CorridorSection[] = [];
  const sectionNames = [
    "Sharavathi-Shimoga", "Shimoga-Sira", "Sira-Nelamangala", "Nelamangala-Peena"
  ];

  // 38 sections, 76 lines (2 per section)
  for (let i = 0; i < 38; i++) {
    sections.push({
      section: i,
      km_from: i * 9.5, // approximate
      km_to: (i + 1) * 9.5,
      line_a: i * 2,
      line_b: i * 2 + 1,
      name: `Section ${i}`,
    });
  }
  return sections;
}

// Helper: Build line loadings from mitigation result
export function useLineLoadings(mitigation: MitigateResponse | null): LineLoading[] {
  if (!mitigation) return [];

  const loadings: LineLoading[] = [];
  // This would come from the pandapower network result
  // For now, return empty - the map will use loadingOverride from mitigation result
  return loadings;
}