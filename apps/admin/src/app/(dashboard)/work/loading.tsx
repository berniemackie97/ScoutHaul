export default function WorkLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading work">
      <div className="bg-muted h-8 w-40 animate-pulse rounded" />
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((index) => (
            <div key={index} className="bg-muted h-11 animate-pulse rounded-md" />
          ))}
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="bg-muted h-16 animate-pulse rounded-lg" />
          ))}
        </div>
        <div className="bg-muted hidden h-72 animate-pulse rounded-lg lg:block" />
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
