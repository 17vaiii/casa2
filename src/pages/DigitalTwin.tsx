// src/pages/DigitalTwin.tsx
// Live digital twin of the corridor: one shared simulation, streamed over /ws/twin.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCorridorSections } from "@hooks/useGridSimulation";
import { useTwinStream } from "@hooks/useTwinStream";
import type { ConnectionStatus } from "@hooks/useTwinStream";
import { CorridorStrip } from "@components/twin/CorridorStrip";
import type { View } from "@components/twin/CorridorStrip";
import { ForkPanel } from "@components/twin/ForkPanel";
import { HealthPanel } from "@components/twin/HealthPanel";
import { Inspector } from "@components/twin/Inspector";
import { KpiStrip } from "@components/twin/KpiStrip";
import { TwinControls } from "@components/twin/TwinControls";
import type { Meter } from "@components/twin/TwinControls";
import { Badge } from "@components/twin/format";

async function loadMeters(): Promise<Meter[]> {
  const response = await fetch("/api/twin/meters");
  if (!response.ok) throw new Error(`Cannot load meters (${response.status})`);
  return response.json();
}

function Connection({ status, retryInMs }: { status: ConnectionStatus; retryInMs: number | null }) {
  if (status === "open") return <Badge tone="normal" icon="sensors">stream connected</Badge>;
  if (status === "connecting") return <Badge tone="unavailable" icon="hourglass_empty">connecting…</Badge>;
  return (
    <Badge tone="critical" icon="sensors_off">
      {retryInMs === null ? "reconnecting…" : `disconnected · retry in ${(retryInMs / 1000).toFixed(1)} s`}
    </Badge>
  );
}

export function DigitalTwin() {
  const { frame, history, status, retryInMs, reply, send } = useTwinStream();
  const sections = useCorridorSections();
  const meters = useQuery({ queryKey: ["twin-meters"], queryFn: loadMeters, staleTime: Infinity });
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>("est");

  // A substation is metered when it has a voltage meter.
  const metered = useMemo(
    () => new Set((meters.data ?? []).filter((m) => m.label.endsWith(" voltage")).map((m) => m.label.replace(/ voltage$/, ""))),
    [meters.data]
  );

  return (
    <div className="p-page-margin flex flex-col gap-gutter-lg">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-headline-md text-dark-on-surface">Digital Twin</h2>
          <p className="font-body text-body-sm text-dark-on-surface-variant">
            Simulation-driven twin · illustrative corridor (assumed parameters)
          </p>
        </div>
        <Connection status={status} retryInMs={retryInMs} />
      </header>

      {!frame || sections.length === 0 ? (
        <p role="status" className="font-mono text-mono-sm text-dark-on-surface-variant">
          {status === "open" ? "Waiting for the first frame…" : "Connecting to the twin at /ws/twin…"}
        </p>
      ) : (
        <>
          <KpiStrip frame={frame} />
          <section
            aria-label="Corridor"
            className="p-4 rounded-md bg-dark-surface-container border border-dark-outline-variant"
          >
            <CorridorStrip
              frame={frame}
              sections={sections}
              metered={metered}
              view={view}
              onViewChange={setView}
              selected={selected}
              onSelect={setSelected}
            />
          </section>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-gutter-lg items-start">
            <Inspector frame={frame} sections={sections} line={selected} history={history} />
            <TwinControls
              frame={frame}
              sections={sections}
              selected={selected}
              meters={meters.data ?? []}
              send={send}
              reply={reply}
            />
            <HealthPanel frame={frame} sections={sections} onSelect={setSelected} />
          </div>
          <ForkPanel frame={frame} sections={sections} selected={selected} send={send} />
        </>
      )}
    </div>
  );
}
