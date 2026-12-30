'use client';

type WorkspaceSkeletonProps = {
  variant?: 'page' | 'cards' | 'table';
  label?: string;
  rows?: number;
};

export default function WorkspaceSkeleton({
  variant = 'page',
  label = 'Loading…',
  rows = 3,
}: WorkspaceSkeletonProps) {
  const items = Array.from({ length: Math.max(1, rows) }, (_, i) => i);

  return (
    <div className={`ws-skeleton ws-skeleton--${variant}`} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {variant === 'page' && (
        <>
          <div className="ws-skeleton-bar ws-skeleton-title" aria-hidden="true" />
          <div className="ws-skeleton-grid" aria-hidden="true">
            <div className="ws-skeleton-card" />
            <div className="ws-skeleton-card" />
            <div className="ws-skeleton-card" />
            <div className="ws-skeleton-card" />
          </div>
          <div className="ws-skeleton-panel" aria-hidden="true">
            {items.map((idx) => (
              <div key={idx} className="ws-skeleton-row" />
            ))}
          </div>
        </>
      )}
      {variant === 'cards' && (
        <div className="ws-skeleton-cards" aria-hidden="true">
          {items.map((idx) => (
            <div key={idx} className="ws-skeleton-card" />
          ))}
        </div>
      )}
      {variant === 'table' && (
        <div className="ws-skeleton-panel" aria-hidden="true">
          <div className="ws-skeleton-bar ws-skeleton-head" />
          {items.map((idx) => (
            <div key={idx} className="ws-skeleton-row" />
          ))}
        </div>
      )}
    </div>
  );
}
