export default function TaxLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading sales tax">
      <div className="bg-muted h-8 w-44 animate-pulse rounded" />
      <div className="bg-muted h-24 animate-pulse rounded-lg" />
      <div className="bg-muted h-64 animate-pulse rounded-lg" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
