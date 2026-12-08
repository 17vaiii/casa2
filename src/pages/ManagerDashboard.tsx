import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { createRecommendationAudit, verifyRecommendation } from "@api/client";
import type { MitigateResponse } from "@api/types";
import { useFeederBalanceData, useInspectionLeadsData } from "@hooks/useStaticData";
import { hashConsumerId } from "@utils/hashId";

type ReviewStatus = "acknowledged" | "reviewed";
type Reviews = Record<string, { auditId: string; status?: ReviewStatus }>;
const REVIEWS_KEY = "cascadeguard-manager-reviews";

const SUBSTATION_MARKERS = [
  { name: "Sharavathi", cx: 70, stroke: "#6CD3F7", fill: "#171F33", r: 12, defaultFeeder: "SHV-01", defaultState: "Normal (62.1%)", defaultLoss: "3.1% residual" },
  { name: "Shivamogga", cx: 210, stroke: "#F59E0B", fill: "#171F33", r: 12, defaultFeeder: "FDR-SMG-02", defaultState: "High Load (88.4%)", defaultLoss: "11.2% residual (Z: +2.8)" },
  { name: "Sira / K.B. Cross", cx: 360, stroke: "#6CD3F7", fill: "#171F33", r: 12, defaultFeeder: "FDR-SRA-01", defaultState: "High Load (86.7%)", defaultLoss: "6.4% residual (Z: +1.1)" },
  { name: "Nelamangala", cx: 510, stroke: "#10B981", fill: "#171F33", r: 12, defaultFeeder: "FDR-NLM-03", defaultState: "Normal (64.8%)", defaultLoss: "9.8% residual (Z: +2.1)" },
  { name: "Peenya", cx: 650, stroke: "#F87171", fill: "#93000A", r: 14, defaultFeeder: "FDR-PNY-04", defaultState: "Critical (95.4%)", defaultLoss: "18.4% residual (Z: +4.1)" },
];

export function ManagerDashboard() {
  const [layer, setLayer] = useState<"combined" | "resilience" | "loss">("combined");
  const [selectedLoc, setSelectedLoc] = useState({
    name: "Peenya",
    feeder: "FDR-PNY-04",
    state: "Critical (95.4%)",
    loss: "18.4% residual (Z: +4.1)",
  });
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState("all");
  const [drawerLeadId, setDrawerLeadId] = useState<string | null>(null);
  const [reviewFeedback, setReviewFeedback] = useState<string | null>(null);
  const [reviews, setReviews] = useState<Reviews>(() => {
    try {
      return JSON.parse(localStorage.getItem(REVIEWS_KEY) ?? "{}") as Reviews;
    } catch {
      return {};
    }
  });

  useEffect(() => {
    localStorage.setItem(REVIEWS_KEY, JSON.stringify(reviews));
  }, [reviews]);

  const feeders = useFeederBalanceData() ?? [];
  const leads = useInspectionLeadsData() ?? [];
  const queryClient = useQueryClient();
  const latest = queryClient.getQueryData<MitigateResponse>(["latest-simulation"]);

  const getLeadId = (lead: Record<string, unknown>): string =>
    String(lead.consumer_ref ?? lead.lead_id ?? "");
  const getLeadFeeder = (lead: Record<string, unknown>): string =>
    typeof lead.feeder_id === "string"
      ? lead.feeder_id
      : typeof lead.dt_id === "string"
      ? lead.dt_id.replace(/_DT\d+$/, "")
      : "—";
  const getLeadLocation = (lead: Record<string, unknown>): string =>
    String(
      lead.substation ??
        feeders.find((f) => f.node_id === getLeadFeeder(lead))?.substation ??
        "Corridor"
    );

  const reviewMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: ReviewStatus }) => {
      let auditId = reviews[id]?.auditId;
      if (!auditId) {
        const record = await createRecommendationAudit({
          recommendation: { kind: "bundled_inspection_lead_review", lead_ref: id },
          data_refs: [id, "inspection_leads.json"],
        });
        auditId = record.audit_id;
        setReviews((curr) => ({ ...curr, [id]: { auditId } }));
      }
      await verifyRecommendation(auditId, {
        verified: false,
        outcome: "manager_review",
        details: { review_status: status, theft_confirmed: false },
      });
      return { id, status, auditId };
    },
    onSuccess: ({ id, status, auditId }) => {
      setReviews((curr) => ({ ...curr, [id]: { auditId, status } }));
      setReviewFeedback(`Saved "${status}" to audit ${auditId}`);
      void queryClient.invalidateQueries({ queryKey: ["audit", auditId] });
    },
    onError: (err) => {
      setReviewFeedback(err instanceof Error ? err.message : "Failed to persist review");
    },
  });

  const filteredLeads = leads.filter((row) => {
    const score = Number(row.score ?? 0);
    const band = score >= 0.7 ? "high" : score >= 0.4 ? "medium" : "low";
    const id = getLeadId(row as Record<string, unknown>);
    const loc = getLeadLocation(row as Record<string, unknown>);
    const q = search.trim().toLowerCase();
    return (
      (severity === "all" || band === severity) &&
      (!q ||
        [id, hashConsumerId(id), getLeadFeeder(row as Record<string, unknown>), loc].some((v) =>
          String(v ?? "").toLowerCase().includes(q)
        ))
    );
  });

  const activeLead = leads.find((l) => getLeadId(l as Record<string, unknown>) === drawerLeadId);
  const flaggedCount = feeders.filter((f) => f.flagged).length;

  return (
    <div className="flex-1 flex flex-col p-4 gap-4 min-w-0">
      {/* Compact Overview Row */}
      <section aria-label="Corridor overview metrics" className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-dark-outline">Latest Scenario</span>
            <span className="font-mono text-mono-sm text-dark-secondary">Backend Result</span>
          </div>
          <span className="mt-1 block font-mono text-mono-md text-status-normal">
            {latest
              ? `${latest.stage.replace(/_/g, " ")} · ${latest.recommendation.total_lost_mw.toFixed(1)} MW loss`
              : "Awaiting simulation run"}
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-dark-outline">Flagged Feeders</span>
            <span className="font-mono text-mono-sm text-dark-secondary">Bundled · 30d</span>
          </div>
          <span className="mt-1 block font-mono text-mono-lg text-status-high tabular-nums">
            {flaggedCount} / {feeders.length || 18}
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-dark-outline">Ranked Leads</span>
            <span className="font-mono text-mono-sm text-dark-secondary">Requires inspection</span>
          </div>
          <span className="mt-1 block font-mono text-mono-lg text-status-critical tabular-nums">
            {leads.length}
          </span>
        </div>
        <div className="p-3.5 rounded-md bg-dark-surface-container border border-dark-outline-variant">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-dark-outline">Active SCADA Failures</span>
            <span className="font-mono text-mono-sm text-dark-outline">No Live Feed</span>
          </div>
          <span className="mt-1 block font-mono text-mono-md text-status-unavailable">Unavailable</span>
        </div>
      </section>

      {/* Map + Location Details & Feeder Anomaly Rankings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section
          aria-label="Corridor location overview map"
          className="xl:col-span-7 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col overflow-hidden"
        >
          <div className="px-3 py-2 bg-dark-surface-container-low border-b border-dark-outline-variant flex items-center justify-between gap-2">
            <span className="font-title text-title-sm text-dark-on-surface">Corridor Asset &amp; Loss Map</span>
            <div className="flex items-center gap-1" role="group" aria-label="Map layer">
              {(
                [
                  ["combined", "Combined"],
                  ["resilience", "Grid"],
                  ["loss", "Loss"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLayer(key)}
                  className={
                    layer === key
                      ? "px-2 py-0.5 rounded bg-dark-surface-container-high text-dark-primary border border-dark-primary/40 font-label text-label-sm"
                      : "px-2 py-0.5 rounded text-dark-on-surface-variant hover:bg-dark-surface-container font-label text-label-sm"
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-dark-surface-container-lowest p-3 flex-1 flex items-center justify-center">
            <svg viewBox="0 0 720 220" className="w-full h-auto max-h-[240px]" role="img" aria-label="Corridor map with substation anomaly markers">
              <path d="M 70 110 L 210 110 L 360 110 L 510 110 L 650 110" fill="none" stroke="#3E484D" strokeWidth="3" />
              {layer !== "loss" && (
                <path d="M 70 110 L 210 110" fill="none" stroke="#F87171" strokeWidth="4" strokeDasharray="6 4" />
              )}
              {layer !== "resilience" && (
                <path d="M 510 110 L 650 110" fill="none" stroke="#F59E0B" strokeWidth="4" />
              )}
              {SUBSTATION_MARKERS.map((m) => (
                <g
                  key={m.name}
                  className="cursor-pointer"
                  onClick={() =>
                    setSelectedLoc({
                      name: m.name,
                      feeder: m.defaultFeeder,
                      state: m.defaultState,
                      loss: m.defaultLoss,
                    })
                  }
                >
                  <circle cx={m.cx} cy={110} r={m.r} fill={m.fill} stroke={m.stroke} strokeWidth="2.5" />
                  <text
                    x={m.cx}
                    y={140}
                    textAnchor="middle"
                    fill="#DAE2FD"
                    fontSize="11"
                    fontWeight={m.name === "Peenya" ? "600" : undefined}
                    fontFamily="Inter"
                  >
                    {m.name}
                  </text>
                </g>
              ))}
            </svg>
          </div>

          <div className="p-3 bg-dark-surface-container-low border-t border-dark-outline-variant flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <span className="block text-label-sm text-dark-outline">Selected Location</span>
                <span className="font-title text-title-sm text-dark-primary">
                  {selectedLoc.name} ({selectedLoc.feeder})
                </span>
              </div>
              <div>
                <span className="block text-label-sm text-dark-outline">Asset State</span>
                <span className="font-mono text-mono-sm text-status-critical">{selectedLoc.state}</span>
              </div>
              <div>
                <span className="block text-label-sm text-dark-outline">Unexplained Residual</span>
                <span className="font-mono text-mono-sm text-status-high">{selectedLoc.loss}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/simulate"
                className="px-2.5 py-1 rounded bg-dark-surface-container-high text-dark-on-surface border border-dark-outline-variant font-label text-label-sm hover:border-dark-primary"
              >
                Simulate →
              </Link>
              <Link
                to="/loss-theft"
                className="px-2.5 py-1 rounded bg-dark-primary text-dark-on-primary font-label text-label-sm"
              >
                Loss Analytics →
              </Link>
            </div>
          </div>
        </section>

        {/* Feeder Anomaly Rankings */}
        <section
          aria-label="Feeder anomaly rankings"
          className="xl:col-span-5 rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col"
        >
          <div className="px-3.5 py-2.5 bg-dark-surface-container-low border-b border-dark-outline-variant flex items-center justify-between">
            <h2 className="font-title text-title-sm text-dark-on-surface">Feeder Anomaly Rankings</h2>
            <span className="font-mono text-mono-sm text-dark-outline">Bundled · Z-Score</span>
          </div>
          <div className="divide-y divide-dark-outline-variant max-h-[320px] overflow-y-auto">
            {feeders.slice(0, 8).map((f) => (
              <button
                key={f.node_id}
                type="button"
                onClick={() =>
                  setSelectedLoc({
                    name: f.substation ?? f.node_id.split("_F")[0] ?? f.node_id,
                    feeder: f.node_id,
                    state: f.flagged ? "Flagged" : "Normal",
                    loss: `${f.change_pct.toFixed(1)}% change (Z: ${f.z.toFixed(2)})`,
                  })
                }
                className="w-full text-left px-3.5 py-2.5 hover:bg-dark-surface-container-high flex items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono text-mono-md text-dark-primary">{f.node_id}</span>
                  <span className="block font-body text-body-sm text-dark-on-surface-variant">
                    {f.substation ?? f.node_id.split("_F")[0] ?? "Corridor"} · {f.change_pct.toFixed(1)}% change
                  </span>
                </div>
                <div className="text-right">
                  <span
                    className={`font-mono text-mono-md tabular-nums ${
                      f.z >= 3 ? "text-status-critical" : f.z >= 2 ? "text-status-high" : "text-dark-on-surface"
                    }`}
                  >
                    Z: {f.z >= 0 ? `+${f.z.toFixed(2)}` : f.z.toFixed(2)}
                  </span>
                  <span className="block font-label text-label-sm text-status-high">
                    {f.flagged ? "Requires field inspection" : "Watchlist"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Field Inspection Lead Review Table */}
      <section
        aria-label="Field inspection lead review"
        className="rounded-md bg-dark-surface-container border border-dark-outline-variant flex flex-col"
      >
        <div className="p-3.5 bg-dark-surface-container-low border-b border-dark-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-title text-title-md text-dark-on-surface">Field Inspection Lead Review</h2>
            <p className="font-body text-body-sm text-dark-on-surface-variant">
              Inspection leads are hypotheses for field verification · High ≥ 0.7, Medium 0.4–&lt;0.7, Low &lt; 0.4
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search feeder or masked ref..."
              className="bg-dark-surface-container border border-dark-outline-variant rounded px-2.5 py-1 font-body text-body-sm text-dark-on-surface placeholder:text-dark-outline"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              aria-label="Filter by severity"
              className="bg-dark-surface-container border border-dark-outline-variant rounded px-2.5 py-1 font-label text-label-sm text-dark-on-surface"
            >
              <option value="all">All Severities</option>
              <option value="high">High (≥ 0.7)</option>
              <option value="medium">Medium (0.4–0.69)</option>
              <option value="low">Low (&lt; 0.4)</option>
            </select>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSeverity("all");
              }}
              className="px-2.5 py-1 rounded bg-dark-surface-container-high text-dark-on-surface-variant font-label text-label-sm hover:text-dark-on-surface"
            >
              Clear All
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-dark-outline-variant bg-dark-surface-container-low font-label text-label-md text-dark-on-surface-variant">
                <th className="px-3 py-2.5">Rank</th>
                <th className="px-3 py-2.5">Location</th>
                <th className="px-3 py-2.5">Feeder</th>
                <th className="px-3 py-2.5">Masked Consumer Ref</th>
                <th className="px-3 py-2.5">Score / Severity</th>
                <th className="px-3 py-2.5">Confidence</th>
                <th className="px-3 py-2.5">Review State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-outline-variant font-mono text-mono-sm">
              {filteredLeads.map((row) => {
                const id = getLeadId(row as Record<string, unknown>);
                const loc = getLeadLocation(row as Record<string, unknown>);
                const score = Number(row.score ?? 0);
                const band = score >= 0.7 ? "High" : score >= 0.4 ? "Medium" : "Low";
                const status = reviews[id]?.status;
                return (
                  <tr
                    key={id}
                    onClick={() => {
                      setDrawerLeadId(id);
                      setReviewFeedback(null);
                    }}
                    className="cursor-pointer hover:bg-dark-surface-container-high"
                  >
                    <td className="px-3 py-2.5 tabular-nums">#{row.rank}</td>
                    <td className="px-3 py-2.5 font-body text-body-sm">{loc}</td>
                    <td className="px-3 py-2.5 text-dark-primary">{getLeadFeeder(row as Record<string, unknown>)}</td>
                    <td className="px-3 py-2.5">{hashConsumerId(id)}</td>
                    <td
                      className={`px-3 py-2.5 tabular-nums ${
                        band === "High" ? "text-status-critical" : band === "Medium" ? "text-status-high" : "text-dark-on-surface"
                      }`}
                    >
                      {score.toFixed(2)} · {band}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{row.confidence ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded bg-dark-surface-container-high border font-label text-label-sm ${
                          status === "reviewed"
                            ? "border-status-normal text-status-normal"
                            : status === "acknowledged"
                            ? "border-dark-primary text-dark-primary"
                            : "border-status-high text-status-high"
                        }`}
                      >
                        {status === "reviewed"
                          ? "Reviewed"
                          : status === "acknowledged"
                          ? "Acknowledged"
                          : "Pending Review"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Lead Evidence Drawer */}
      {activeLead && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Inspection lead evidence drawer"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-dark-surface-container-high border-l border-dark-outline-variant p-5 flex flex-col justify-between"
        >
          <div className="flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-dark-outline-variant pb-3">
              <div>
                <h2 className="font-headline text-headline-md text-dark-on-surface">
                  {hashConsumerId(getLeadId(activeLead as Record<string, unknown>))}
                </h2>
                <p className="font-mono text-mono-sm text-dark-on-surface-variant">
                  {getLeadFeeder(activeLead as Record<string, unknown>)} · {getLeadLocation(activeLead as Record<string, unknown>)} · Score{" "}
                  {Number(activeLead.score).toFixed(2)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerLeadId(null)}
                aria-label="Close lead drawer"
                className="w-8 h-8 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface flex items-center justify-center"
              >
                <span className="material-symbols-outlined text-body-md" aria-hidden="true">close</span>
              </button>
            </div>

            <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant text-body-sm">
              <span className="block font-label text-label-sm text-dark-primary mb-1">Reason Codes</span>
              <ul className="list-disc pl-4 text-dark-on-surface-variant space-y-1">
                {(activeLead.reason_codes ?? []).map((rc: { code: string; kind: string; text: string }) => (
                  <li key={rc.code}>
                    <span className={rc.kind === "supporting" ? "text-status-normal" : "text-status-high"}>
                      [{rc.kind}]
                    </span>{" "}
                    {rc.text}
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-3 rounded bg-dark-surface-container border border-dark-outline-variant font-mono text-mono-sm">
              <span className="block text-dark-outline">
                Conformal Score Interval: [{activeLead.score_interval?.join(", ") ?? "—"}]
              </span>
              <span className="block text-dark-outline mt-1">
                Audit ID: {reviews[getLeadId(activeLead as Record<string, unknown>)]?.auditId ?? "Not yet recorded"}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-dark-outline-variant flex flex-col gap-2">
            <div className="flex gap-2">
              <button
                type="button"
                disabled={reviewMutation.isPending}
                onClick={() =>
                  reviewMutation.mutate({
                    id: getLeadId(activeLead as Record<string, unknown>),
                    status: "acknowledged",
                  })
                }
                className="flex-1 py-2 rounded bg-dark-surface-container border border-dark-outline-variant text-dark-on-surface font-label text-label-md"
              >
                Acknowledge
              </button>
              <button
                type="button"
                disabled={reviewMutation.isPending}
                onClick={() =>
                  reviewMutation.mutate({
                    id: getLeadId(activeLead as Record<string, unknown>),
                    status: "reviewed",
                  })
                }
                className="flex-1 py-2 rounded bg-dark-primary text-dark-on-primary font-label text-label-md"
              >
                Mark Reviewed
              </button>
            </div>
            {reviewFeedback && <span className="font-mono text-mono-sm text-status-normal">{reviewFeedback}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
