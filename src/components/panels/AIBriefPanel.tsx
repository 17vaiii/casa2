// src/components/panels/AIBriefPanel.tsx
import { Alert, Expander } from "@components/ui";
import type { MitigateResponse } from "@api/types";

interface AIBriefPanelProps {
  mitigation: MitigateResponse;
}

export function AIBriefPanel({ mitigation }: AIBriefPanelProps) {
  const brief = mitigation.brief;

  if (!brief) {
    return (
      <Alert variant="info">
        AI brief not available. Enable <code>brief: true</code> in mitigation options.
      </Alert>
    );
  }

  return (
    <Expander title="📝 AI Incident Brief" defaultOpen={true}>
      <div className="prose prose-invert max-w-none">
        <p className="text-sm text-muted mb-2">Mode: {brief.mode}</p>
        <div dangerouslySetInnerHTML={{ __html: brief.brief.replace(/\n/g, "<br/>") }} />
        {brief.warnings?.length && (
          <Alert variant="warning" className="mt-3">
            Warnings: {brief.warnings.join("; ")}
          </Alert>
        )}
        <details className="mt-3">
          <summary className="text-sm">Citations</summary>
          <ul className="text-sm mt-2 space-y-1">
            {brief.citations.filter(c => c.cited).map((cit, i) => (
              <li key={i}>[{cit.n}] {cit.title} - {cit.section} ({cit.status})</li>
            ))}
          </ul>
        </details>
      </div>
    </Expander>
  );
}