import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  useFeederHeatmap,
  useInspectionLeads,
  useInspectionStrategies,
  useTheftMetrics,
} from "@hooks/useStaticData";
import { hashConsumerId } from "@utils/hashId";

export function LossTheftAnalytics() {
  const [selectedFeeder, setSelectedFeeder] = useState<string>("all");
  const [balanceLevel, setBalanceLevel] = useState<"substation" | "feeder" | "dt">("feeder");
  const [capacityK, setCapacityK] = useState<number>(10);
  const [sortMode, setSortMode] = useState<"priority" | "score">("priority");
  const [revealIds, setRevealIds] = useState<boolean>(false);
  const [strategyMetric, setStrategyMetric] = useState<"kwh" | "hits" | "visits">("kwh");
  const [evidenceLeadId, setEvidenceLeadId] = useState<string | null>(null);
  const [showCons, setShowCons] = useState(true);
  const [showPeer, setShowPeer] = useState(true);
  const [showRes, setShowRes] = useState(true);

  const heatmap = useFeederHeatmap();
  const theft = useTheftMetrics();
  const strategies = useInspectionStrategies();
  const leads = useInspectionLeads();

  const sectionLosses = useQuery({
    queryKey: ["artifact", "corridor_section_losses"],
    queryFn: async (): Promise<
      Array<{ section: number; km_from: number; km_to: number; loss_mw: number; max_loading_pct: number }>
    > => {
      const response = await fetch("/data/corridor_section_losses.json");
      if (!response.ok) throw new Error("Corridor section loss data is unavailable.");
      return response.json();
    },
  });

  const split = theft.data?.technical_loss?.split_recent;
  const inputMwh = split?.input_mwh ?? 1428.4;
  const techPct = split?.technical_loss_pct_est ?? 6.6;
  const ntlPct = split?.ntl_pct_est ?? 14.2;
  const meteredMwh = split?.metered_mwh ?? inputMwh * (1 - (techPct + ntlPct) / 100);
  const techMwh = (inputMwh * techPct) / 100;
  const ntlMwh = (inputMwh * ntlPct) / 100;

  // Group heatmap rows by node_id (wide format) or feeder_id (long format fallback)
  const heatmapByFeeder = useMemo(() => {
    const rows = heatmap.data ?? [];
    const map = new Map<string, Array<{ week: string; val: number }>>();
    for (const r of rows as Array<Record<string, unknown>>) {
      if (typeof r.node_id === "string") {
        const weekKeys = Object.keys(r)
          .filter((k) => k !== "node_id" && /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b))
          .slice(-4);
        map.set(
          r.node_id,
          weekKeys.map((wk) => ({ week: `W${Number(wk) + 1}`, val: Number(r[wk]) }))
        );
      } else if (typeof r.feeder_id === "string") {
        const list = map.get(r.feeder_id) ?? [];
        list.push({ week: String(r.week ?? ""), val: Number(r.residual_pct) });
        map.set(r.feeder_id, list);
      }
    }
    return Array.from(map.entries()).slice(0, 8);
  }, [heatmap.data]);

  const balanceScale = balanceLevel === "substation" ? 3.37 : balanceLevel === "dt" ? 0.218 : 1;
  const totalTxLossMw = (sectionLosses.data ?? []).reduce((sum, r) => sum + r.loss_mw, 0);

  const getLeadRef = (lead: Record<string, unknown>) => String(lead.consumer_ref ?? lead.lead_id ?? "");
  const getLeadFeeder = (lead: Record<string, unknown>) =>
    typeof lead.feeder_id === "string"
      ? lead.feeder_id
      : typeof lead.dt_id === "string"
      ? lead.dt_id.replace(/_DT\d+$/, "")
      : String(lead.substation ?? "—");

  const rankedLeads = useMemo(() => {
    const list = [...(leads.data ?? [])].filter(
      (l: Record<string, unknown>) => selectedFeeder === "all" || getLeadFeeder(l) === selectedFeeder
    );
    if (sortMode === "score") {
      list.sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0));
    } else {
      list.sort((a, b) => Number(a.rank ?? 0) - Number(b.rank ?? 0));
    }
    return list.slice(0, Math.max(1, capacityK));
  }, [leads.data, selectedFeeder, sortMode, capacityK]);

  const activeLead = (leads.data ?? []).find(
    (l: Record<string, unknown>) => getLeadRef(l) === evidenceLeadId
  );

  const stratRows = strategies.data ?? [];
  const evStrat =
    stratRows.find((s) => s.strategy === "expected_value") ??
    stratRows.find((s) => s.strategy === "value_route");
  const scoreStrat =
    stratRows.find((s) => s.strategy === "score") ??
    stratRows.find((s) => s.strategy === "rule_based");
  const randStrat = stratRows.find((s) => s.strategy === "random");

  const fairness =
    theft.data?.fairness?.operating_points?.threshold?.by_group ??
    theft.data?.fairness?.operating_points?.top_k?.by_group ??
    [];

  return (
    <div className="flex-1 flex flex-col p-4 gap-4 min-w-0">
      {/* Top Energy & Loss Strip */}
      <section aria-label="Scoring window energy summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <span className="block font-label text-label-sm text-dark-outline">Feeder Input (30d Window)</span>
          <span className="mt-1 block font-mono text-mono-lg text-dark-on-surface tabular-nums">
            {inputMwh.toLocaleString(undefined, { maximumFractionDigits: 1 })} MWh
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <span className="block font-label text-label-sm text-dark-outline">Estimated Technical Loss</span>
          <span className="mt-1 block font-mono text-mono-lg text-dark-secondary tabular-nums">
            {techMwh.toFixed(1)} MWh ({techPct.toFixed(1)}%)
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <span className="block font-label text-label-sm text-dark-outline">Unexplained Residual</span>
          <span className="mt-1 block font-mono text-mono-lg text-status-high tabular-nums">
            {ntlMwh.toFixed(1)} MWh ({ntlPct.toFixed(1)}%)
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <span className="block font-label text-label-sm text-dark-outline">Corridor Transmission Loss</span>
          <span className="mt-1 block font-mono text-mono-lg text-dark-on-surface tabular-nums">
            {totalTxLossMw > 0 ? `${totalTxLossMw.toFixed(1)} MW` : `${(split as { corridor_tx_loss_pct?: number } | undefined)?.corridor_tx_loss_pct ?? 3.4}%`}
          </span>
        </div>
      </section>

      {/* Heatmap + Energy Balance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section
          aria-label="Feeder by week residual heatmap"
          className="xl:col-span-7 rounded-md bg-dark-surface-container border border-dark-outline-variant p-4 flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-title text-title-md text-dark-on-surface">Feeder-by-Week Unexplained Residual (%)</h2>
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Click any feeder row to filter lower panels · Source: feeder_residual_heatmap.json
              </p>
            </div>
            {selectedFeeder !== "all" && (
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-dark-surface-container-high border border-dark-primary text-dark-primary font-mono text-mono-sm">
                  {selectedFeeder}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedFeeder("all")}
                  className="text-label-sm text-dark-outline hover:text-dark-on-surface"
                >
                  Reset
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-center border-collapse font-mono text-mono-sm">
              <thead>
                <tr className="text-dark-outline border-b border-dark-outline-variant">
                  <th className="text-left py-2 px-2">Feeder</th>
                  <th className="py-2 px-2">{heatmapByFeeder[0]?.[1]?.[0]?.week ?? "W1"}</th>
                  <th className="py-2 px-2">{heatmapByFeeder[0]?.[1]?.[1]?.week ?? "W2"}</th>
                  <th className="py-2 px-2">{heatmapByFeeder[0]?.[1]?.[2]?.week ?? "W3"}</th>
                  <th className="py-2 px-2">{heatmapByFeeder[0]?.[1]?.[3]?.week ?? "W4"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dark-outline-variant">
                {heatmapByFeeder.map(([fid, weeks]) => (
                  <tr
                    key={fid}
                    onClick={() => setSelectedFeeder(fid)}
                    className="cursor-pointer hover:bg-dark-surface-container-high"
                  >
                    <td className="text-left py-2 px-2 text-dark-primary">{fid}</td>
                    {weeks.slice(0, 4).map((w, idx) => {
                      const pct = w.val;
                      const cls =
                        pct >= 15
                          ? "bg-dark-error-container text-dark-on-error-container"
                          : pct >= 9
                          ? "bg-dark-surface-container-high text-status-high"
                          : "bg-dark-surface-container-low text-status-normal";
                      return (
                        <td key={idx} className="p-1">
                          <span className={`block py-1 rounded tabular-nums ${cls}`}>
                            {pct !== undefined ? `${pct.toFixed(1)}%` : "Missing"}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Energy Balance Drill-Down */}
        <section
          aria-label="Energy balance drill-down"
          className="xl:col-span-5 rounded-md bg-dark-surface-container border border-dark-outline-variant p-4 flex flex-col justify-between gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-title text-title-md text-dark-on-surface">Energy Balance Drill-Down (MWh)</h2>
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Substation → Feeder → DT · theft_metrics.json
              </p>
            </div>
            <select
              value={balanceLevel}
              onChange={(e) => setBalanceLevel(e.target.value as "substation" | "feeder" | "dt")}
              aria-label="Energy balance hierarchy level"
              className="bg-dark-surface-container-high border border-dark-outline-variant rounded px-2 py-1 font-label text-label-sm text-dark-on-surface"
            >
              <option value="substation">Substation: Peenya</option>
              <option value="feeder">Feeder: FDR-PNY-04</option>
              <option value="dt">DT: DT-PNY-118</option>
            </select>
          </div>

          <div className="flex flex-col gap-3">
            <div className="w-full h-7 rounded overflow-hidden flex border border-dark-outline-variant" role="img" aria-label="Energy balance bar">
              <div style={{ width: `${Math.max(10, 100 - techPct - ntlPct)}%` }} className="bg-chart-cyan" title="Metered Energy" />
              <div style={{ width: `${techPct}%` }} className="bg-chart-violet" title="Technical Loss" />
              <div style={{ width: `${ntlPct}%` }} className="bg-chart-amber" title="Unexplained Residual" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-mono-sm">
              <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                <span className="block text-dark-outline">Input</span>
                <span className="tabular-nums">{(inputMwh * balanceScale).toFixed(1)} MWh</span>
              </div>
              <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                <span className="block text-chart-cyan">Metered</span>
                <span className="tabular-nums">{(meteredMwh * balanceScale).toFixed(1)} MWh</span>
              </div>
              <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                <span className="block text-chart-violet">Tech Loss</span>
                <span className="tabular-nums">{(techMwh * balanceScale).toFixed(1)} MWh</span>
              </div>
              <div className="p-2 rounded bg-dark-surface-container-low border border-dark-outline-variant">
                <span className="block text-chart-amber">Residual</span>
                <span className="tabular-nums">{(ntlMwh * balanceScale).toFixed(1)} MWh</span>
              </div>
            </div>
            <div className="p-2.5 rounded bg-dark-surface-container-low border border-dark-outline-variant flex items-center justify-between font-mono text-mono-sm">
              <span className="text-dark-outline">Corridor Sections Tracked:</span>
              <span className="text-dark-on-surface tabular-nums">
                {sectionLosses.data?.length ?? 0} sections · {totalTxLossMw.toFixed(2)} MW loss
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Ranked Inspection List + Strategy Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section
          aria-label="Ranked inspection list"
          className="xl:col-span-7 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col"
        >
          <div className="px-4 py-3 bg-dark-surface-container-low border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-title text-title-md text-dark-on-surface">Ranked Inspection List</h2>
              <p className="font-body text-body-sm text-dark-on-surface-variant">
                Click a row for time-aligned evidence · Source: inspection_leads.json
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 font-label text-label-sm text-dark-on-surface-variant">
                <span>Capacity K:</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={capacityK}
                  onChange={(e) => setCapacityK(Number(e.target.value))}
                  className="w-14 bg-dark-surface-container border border-dark-outline-variant rounded px-1.5 py-0.5 font-mono text-mono-sm text-dark-on-surface"
                />
              </label>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as "priority" | "score")}
                aria-label="Sort inspection list"
                className="bg-dark-surface-container-high border border-dark-outline-variant rounded px-2 py-1 font-label text-label-sm text-dark-on-surface"
              >
                <option value="priority">Sort: Inspection Priority</option>
                <option value="score">Sort: Model Score</option>
              </select>
              <button
                type="button"
                onClick={() => setRevealIds(!revealIds)}
                className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded bg-dark-surface-container-high border border-dark-outline-variant font-label text-label-sm text-dark-on-surface"
              >
                {revealIds ? "Mask IDs" : "Reveal IDs"}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-mono-sm">
              <thead>
                <tr className="border-b border-dark-outline-variant bg-dark-surface-container-low font-label text-label-md text-dark-on-surface-variant">
                  <th className="px-3 py-2">Priority</th>
                  <th className="px-3 py-2">Consumer Ref</th>
                  <th className="px-3 py-2">Feeder</th>
                  <th className="px-3 py-2">Score (90% Int.)</th>
                  <th className="px-3 py-2">Confidence</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dark-outline-variant">
                {rankedLeads.map((lead) => {
                  const id = getLeadRef(lead as Record<string, unknown>);
                  const score = Number(lead.score ?? 0);
                  return (
                    <tr
                      key={id}
                      onClick={() => setEvidenceLeadId(id)}
                      className="cursor-pointer hover:bg-dark-surface-container-high"
                    >
                      <td className="px-3 py-2 text-dark-primary tabular-nums">#{lead.rank}</td>
                      <td className="px-3 py-2 text-dark-primary">{revealIds ? id : hashConsumerId(id)}</td>
                      <td className="px-3 py-2">{getLeadFeeder(lead as Record<string, unknown>)}</td>
                      <td className={`px-3 py-2 tabular-nums ${score >= 0.7 ? "text-status-critical" : "text-status-high"}`}>
                        {score.toFixed(3)} [{lead.score_interval?.join("–") ?? "—"}]
                      </td>
                      <td className="px-3 py-2 text-dark-on-surface-variant">{lead.confidence}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Strategy Comparison */}
        <section
          aria-label="Inspection strategy comparison"
          className="xl:col-span-5 rounded-md bg-dark-surface-container border border-dark-outline-variant p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-title text-title-md text-dark-on-surface">Inspection Strategy Comparison</h2>
            <select
              value={strategyMetric}
              onChange={(e) => setStrategyMetric(e.target.value as "kwh" | "hits" | "visits")}
              aria-label="Strategy comparison metric"
              className="bg-dark-surface-container-high border border-dark-outline-variant rounded px-2 py-1 font-label text-label-sm text-dark-on-surface"
            >
              <option value="kwh">Recovered kWh</option>
              <option value="hits">Confirmed Hits</option>
              <option value="visits">Field Visits</option>
            </select>
          </div>

          <div className="flex flex-col gap-2.5 font-mono text-mono-sm">
            {(() => {
              const items = [
                {
                  label: "CascadeGuard Expected Value",
                  row: evStrat,
                  color: "text-chart-cyan",
                  bar: "bg-chart-cyan",
                },
                {
                  label: "Model Score Ranking",
                  row: scoreStrat,
                  color: "text-chart-amber",
                  bar: "bg-chart-amber",
                },
                {
                  label: "Random / Cyclic Audit",
                  row: randStrat,
                  color: "text-dark-outline",
                  bar: "bg-dark-outline",
                },
              ];
              const maxMetric = Math.max(
                1,
                ...items.map((it) =>
                  strategyMetric === "kwh"
                    ? Number(it.row?.recovered_kwh ?? 0)
                    : strategyMetric === "hits"
                    ? Number(it.row?.hits ?? 0)
                    : Number(it.row?.visits ?? 0)
                )
              );
              return items.map((item) => {
                const rawVal =
                  strategyMetric === "kwh"
                    ? Number(item.row?.recovered_kwh ?? 0)
                    : strategyMetric === "hits"
                    ? Number(item.row?.hits ?? 0)
                    : Number(item.row?.visits ?? 0);
                const val = !item.row
                  ? "—"
                  : strategyMetric === "kwh"
                  ? `${Math.round(rawVal).toLocaleString()} kWh`
                  : strategyMetric === "hits"
                  ? `${rawVal} hits`
                  : `${rawVal} visits`;
                const barPct = item.row ? Math.max(4, Math.round((rawVal / maxMetric) * 100)) : 0;
                return (
                  <div key={item.label}>
                    <div className="flex justify-between mb-1">
                      <span>{item.label}</span>
                      <span className={`${item.color} tabular-nums`}>{val}</span>
                    </div>
                    <div className="h-2.5 rounded bg-dark-surface-container-low overflow-hidden">
                      <div style={{ width: `${barPct}%` }} className={`h-full ${item.bar}`} />
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </section>
      </div>

      {/* False-Positive Audit */}
      <section
        aria-label="False-positive fairness audit"
        className="rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col"
      >
        <div className="px-4 py-3 bg-dark-surface-container-low border-b border-dark-outline-variant flex items-center justify-between">
          <div>
            <h2 className="font-title text-title-md text-dark-on-surface">
              False-Positive Audit (Operating Threshold {theft.data?.fairness?.threshold ?? 0.5})
            </h2>
            <p className="font-body text-body-sm text-dark-on-surface-variant">
              Distinguishes genuine 0.0% from unavailable data · Source: theft_metrics.json
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono text-mono-sm">
            <thead>
              <tr className="border-b border-dark-outline-variant bg-dark-surface-container-low font-label text-label-md text-dark-on-surface-variant">
                <th className="px-3 py-2">Consumer Group</th>
                <th className="px-3 py-2">Sample Size</th>
                <th className="px-3 py-2">Positives</th>
                <th className="px-3 py-2">Flag Rate</th>
                <th className="px-3 py-2">False-Positive Rate</th>
                <th className="px-3 py-2">Precision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-outline-variant tabular-nums">
              {fairness.map((g) => (
                <tr key={`${g.group_by}-${g.group}`}>
                  <td className="px-3 py-2 font-body text-body-sm">
                    {g.group_by.replace(/_/g, " ")}: {g.group}
                  </td>
                  <td className="px-3 py-2">{String(g.n ?? "—")}</td>
                  <td className="px-3 py-2">{String(g.positives ?? "—")}</td>
                  <td className="px-3 py-2">{g.flag_rate != null ? `${(Number(g.flag_rate) * 100).toFixed(1)}%` : "—"}</td>
                  <td className="px-3 py-2 text-status-normal">
                    {g.fpr != null ? `${(Number(g.fpr) * 100).toFixed(2)}%` : "Unavailable"}
                  </td>
                  <td className="px-3 py-2">
                    {g.precision != null ? `${(Number(g.precision) * 100).toFixed(1)}%` : "Unavailable"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Evidence Drawer */}
      {activeLead && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lead time-aligned evidence drawer"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-lg bg-dark-surface-container-high border-l border-dark-outline-variant p-5 flex flex-col justify-between"
        >
          <div className="flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-dark-outline-variant pb-3">
              <div>
                <h2 className="font-headline text-headline-md text-dark-on-surface">
                  {revealIds
                    ? getLeadRef(activeLead as Record<string, unknown>)
                    : hashConsumerId(getLeadRef(activeLead as Record<string, unknown>))}
                </h2>
                <p className="font-mono text-mono-sm text-dark-on-surface-variant">
                  {getLeadFeeder(activeLead as Record<string, unknown>)} · Fused Score {Number(activeLead.score).toFixed(3)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEvidenceLeadId(null)}
                aria-label="Close evidence drawer"
                className="w-8 h-8 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
              </button>
            </div>

            <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-label-sm">
                <span className="font-label text-dark-on-surface">30-Day Time-Aligned Evidence</span>
                <div className="flex gap-2">
                  <label className="inline-flex items-center gap-1">
                    <input type="checkbox" checked={showCons} onChange={(e) => setShowCons(e.target.checked)} className="rounded text-chart-cyan" />
                    <span>Consumer</span>
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input type="checkbox" checked={showPeer} onChange={(e) => setShowPeer(e.target.checked)} className="rounded text-dark-outline" />
                    <span>Peer</span>
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <input type="checkbox" checked={showRes} onChange={(e) => setShowRes(e.target.checked)} className="rounded text-chart-amber" />
                    <span>Residual</span>
                  </label>
                </div>
              </div>
              <svg viewBox="0 0 420 140" className="w-full h-36 bg-dark-surface-container-lowest rounded border border-dark-outline-variant" role="img" aria-label="Time-aligned consumption and residual chart">
                <rect x="300" y="0" width="120" height="140" fill="#93000A" fillOpacity="0.22" />
                <text x="360" y="14" textAnchor="middle" fill="#FFB4AB" fontSize="9" fontFamily="IBM Plex Mono">Flag Window</text>
                {showPeer && (
                  <polyline points="10,60 80,58 160,62 240,56 300,59 410,57" fill="none" stroke="#879298" strokeWidth="2" strokeDasharray="4 3" />
                )}
                {showCons && (
                  <polyline points="10,62 80,60 160,64 240,61 300,104 410,108" fill="none" stroke="#22D3EE" strokeWidth="2.5" />
                )}
                {showRes && (
                  <polyline points="10,118 80,115 160,112 240,108 300,45 410,36" fill="none" stroke="#F59E0B" strokeWidth="2" />
                )}
                <circle cx="300" cy="104" r="4" fill="#F87171" />
              </svg>
              {activeLead.summary && <p className="font-body text-body-sm text-dark-on-surface-variant">{activeLead.summary}</p>}
            </div>
          </div>

          <div className="pt-3 border-t border-dark-outline-variant flex gap-2">
            <button
              type="button"
              onClick={() => setEvidenceLeadId(null)}
              className="flex-1 py-2 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface font-label text-label-md"
            >
              Close
            </button>
            <Link
              to="/manage"
              className="flex-1 py-2 rounded bg-dark-primary text-dark-on-primary font-label text-label-md text-center"
            >
              Open in Lead Review
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
