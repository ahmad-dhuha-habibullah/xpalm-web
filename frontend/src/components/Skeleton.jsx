import React from 'react';

export function Skeleton({ className = '' }) {
  return <div className={`ws-skeleton rounded ${className}`} />;
}

export function SkeletonCard({ rows = 3 }) {
  return (
    <div className="ws-panel rounded p-2.5 space-y-2">
      <Skeleton className="h-3.5 w-1/2" />
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-2.5 w-full" />
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 8, cols = 6 }) {
  return (
    <div className="ws-panel rounded p-3 space-y-2">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: cols }).map((_, c) => (
          <Skeleton key={c} className="h-4 w-full" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className="h-3.5 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonChart() {
  return (
    <div className="ws-panel rounded p-4 space-y-3 h-72 flex flex-col justify-between">
      <div className="flex justify-between items-center">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-4 w-28" />
      </div>
      <div className="flex-1 flex items-end gap-2 pt-4">
        {[35, 58, 42, 75, 68, 84, 52, 91, 64, 72, 48, 80].map((h, idx) => (
          <div key={idx} className="flex-1 ws-skeleton rounded-t" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}
