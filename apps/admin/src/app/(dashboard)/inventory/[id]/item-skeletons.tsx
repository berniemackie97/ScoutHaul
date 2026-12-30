export function FactsSkeleton() {
  return (
    <div className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-3 lg:grid-cols-6" aria-hidden>
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={index} className="bg-card space-y-2 p-4">
          <div className="bg-muted h-3 w-16 animate-pulse rounded" />
          <div className="bg-muted h-6 w-20 animate-pulse rounded" />
        </div>
      ))}
    </div>
  );
}

export function TabSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading section">
      <div className="bg-muted h-40 animate-pulse rounded-lg" />
      <div className="bg-muted h-24 animate-pulse rounded-lg" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
