import React from 'react';

interface RibbonHeaderProps {
  title: string;
  subtitle: string;
  metadata?: string[];
  rightSlot?: React.ReactNode;
}

export const RibbonHeader: React.FC<RibbonHeaderProps> = ({
  title,
  subtitle,
  metadata = [],
  rightSlot,
}) => {
  return (
    <header
      className="cg-surface mb-4 flex flex-wrap items-center justify-between gap-4"
      style={{ borderColor: 'var(--border-accent)' }}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1
            className="m-0 text-xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)', textWrap: 'balance' }}
          >
            {title}
          </h1>
          {metadata.length > 0 && (
            <div className="cg-mono flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              {metadata.map((item, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <span aria-hidden="true">·</span>}
                  <span>{item}</span>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>
        <p className="mt-1 mb-0 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {subtitle}
        </p>
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </header>
  );
};
