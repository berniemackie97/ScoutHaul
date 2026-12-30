export default function InventoryLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading inventory">
      <div className="bg-muted h-8 w-48 animate-pulse rounded" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="bg-muted h-24 animate-pulse rounded-lg" />
        ))}
      </div>
      <div className="bg-muted h-10 w-full max-w-xl animate-pulse rounded-lg" />
      <div className="bg-muted h-80 animate-pulse rounded-lg" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
