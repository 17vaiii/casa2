import React from 'react';
import { ShieldAlert } from 'lucide-react';

interface AdvisoryBannerProps {
  message?: string;
  auditId?: string;
}

export const AdvisoryBanner: React.FC<AdvisoryBannerProps> = ({
  message = 'Advisory Only: All remedial plans require explicit operator approval and AC simulator verification. CascadeGuard never executes automated grid switching.',
  auditId,
}) => (
  <div
    className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-xs"
    style={{
      background: 'rgba(245, 158, 11, 0.07)',
      border: '1px solid rgba(245, 158, 11, 0.28)',
      color: '#fde68a',
    }}
  >
    <div className="flex items-center gap-2.5">
      <ShieldAlert size={16} color="#f59e0b" className="shrink-0" />
      <span>{message}</span>
    </div>
    {auditId && (
      <span className="cg-mono text-xs font-semibold" style={{ color: 'var(--accent-amber)' }}>
        Audit Ref: {auditId}
      </span>
    )}
  </div>
);
