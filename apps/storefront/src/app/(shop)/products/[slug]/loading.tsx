export default function ProductLoading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:py-14" role="status" aria-label="Loading product">
      <div className="h-4 w-28 animate-pulse rounded bg-ink/10" />
      <div className="mt-8 grid gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
        <div className="aspect-[4/5] animate-pulse rounded bg-ink/10" />
        <div>
          <div className="h-4 w-40 animate-pulse rounded bg-ink/10" />
          <div className="mt-4 h-12 w-3/4 animate-pulse rounded bg-ink/10" />
          <div className="mt-6 h-8 w-32 animate-pulse rounded bg-ink/10" />
          <div className="mt-6 space-y-3">
            <div className="h-4 w-full animate-pulse rounded bg-ink/10" />
            <div className="h-4 w-5/6 animate-pulse rounded bg-ink/10" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-ink/10" />
          </div>
          <div className="mt-9 h-64 animate-pulse rounded bg-ink/10" />
        </div>
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
