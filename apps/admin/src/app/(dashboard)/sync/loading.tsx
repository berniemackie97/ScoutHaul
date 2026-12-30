export default function SyncLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading sync">
      <div className="bg-muted h-8 w-32 animate-pulse rounded" />
      <div className="bg-muted h-20 animate-pulse rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="bg-muted h-56 animate-pulse rounded-lg" />
        ))}
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
