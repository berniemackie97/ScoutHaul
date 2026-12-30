export default function OrdersLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading orders">
      <div className="bg-muted h-8 w-40 animate-pulse rounded" />
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="bg-muted h-24 animate-pulse rounded-lg" />
        ))}
      </div>
      <div className="flex gap-2">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="bg-muted h-8 w-24 animate-pulse rounded-full" />
        ))}
      </div>
      <div className="bg-muted h-80 animate-pulse rounded-lg" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
