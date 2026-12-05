import { useMutation } from "@tanstack/react-query";
import { scoreTheftRisk } from "@api/client";
import type { TheftSnapshot, TheftType } from "@api/types";

const halfHour = 30 * 60 * 1000;

export interface Injection {
  feederId: string;
  theftType: TheftType;
  intensity: number;
  duration: number;
  affected: number;
  startDay: number;
  startDate: string;
}

export function buildSyntheticReadings(input: Injection): TheftSnapshot {
  const start = Date.parse(input.startDate + "T00:00:00Z");
  const historyEnd = input.startDay * 48;
  const intervals = historyEnd + input.duration * 48;
  const readings: TheftSnapshot["readings"] = [];
  const feeder_inputs: NonNullable<TheftSnapshot["feeder_inputs"]> = [];
  const tamper_events: NonNullable<TheftSnapshot["tamper_events"]> = [];
  for (let slot = 0; slot < intervals; slot++) {
    const timestamp = new Date(start + slot * halfHour).toISOString();
    const hour = (slot % 48) / 2;
    let total = 0;
    for (let consumer = 0; consumer < 12; consumer++) {
      const consumer_id = `DEMO-${input.feederId}-${consumer + 1}`;
      const consumer_type = (["residential", "commercial", "small_industrial"] as const)[consumer % 3];
      const demand = (0.4 + consumer * 0.12) * (1.2 + 0.5 * Math.cos((hour - 18) * Math.PI / 12))
        * (1 + 0.12 * Math.sin((slot + 3 * consumer) * 0.51));
      const active = slot >= historyEnd && consumer < input.affected;
      const patterns: Record<TheftType, number> = {
        meter_bypass: 0.35,
        meter_stop: hour < 5 ? 0.5 : 0,
        night_tapping: hour < 6 ? 0.45 : 0,
        hooking: 0.25,
        temporary_tampering: Math.floor(slot / 48) % 3 === 0 ? 0.5 : 0,
      };
      const reduction = active ? Math.min(0.9, patterns[input.theftType] * input.intensity) : 0;
      const metered_kwh = demand * (1 - reduction);
      readings.push({ timestamp, consumer_id, consumer_type, feeder_id: input.feederId, metered_kwh });
      total += demand * 1.035;
      if (active && slot === historyEnd && input.theftType === "temporary_tampering") {
        tamper_events.push({ timestamp, consumer_id, event_type: "meter_open" });
      }
    }
    feeder_inputs.push({ timestamp, feeder_id: input.feederId, input_kwh: total });
  }
  return { readings, feeder_inputs, tamper_events, history_end: new Date(start + historyEnd * halfHour).toISOString(), top_k: 12 };
}

export function useTheftScoring() {
  return useMutation({ mutationFn: (input: Injection) => scoreTheftRisk(buildSyntheticReadings(input)) });
}
