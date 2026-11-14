// src/components/panels/SimilarCasesTable.tsx
import type { MitigateResponse } from "@api/types";

interface SimilarCase {
  case_id: string;
  similarity: number;
  action_type: string;
  before_lost_pct: number;
  after_lost_pct: number;
}

interface SimilarCasesTableProps {
  similar: SimilarCase[];
}

export function SimilarCasesTable({ similar }: SimilarCasesTableProps) {
  if (!similar.length) {
    return <p className="text-muted text-sm">No similar cases found. Run mitigation experiment to populate case library.</p>;
  }

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Case</th>
          <th>Similarity</th>
          <th>Action Type</th>
          <th>Loss Before (%)</th>
          <th>Loss After (%)</th>
        </tr>
      </thead>
      <tbody>
        {similar.map((c, i) => (
          <tr key={i}>
            <td className="font-mono">{c.case_id}</td>
            <td>{c.similarity.toFixed(3)}</td>
            <td>{c.action_type}</td>
            <td>{c.before_lost_pct.toFixed(1)}</td>
            <td>{c.after_lost_pct.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}