export default function CartLoading() {
  return (
    <div className="mx-auto max-w-6xl px-6 py-12 md:py-16" role="status" aria-label="Loading cart">
      <div className="h-4 w-24 animate-pulse rounded bg-ink/10" />
      <div className="mt-3 h-10 w-48 animate-pulse rounded bg-ink/10" />
      <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_24rem]">
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-4 border border-rule p-4">
              <div className="aspect-square w-28 animate-pulse rounded bg-ink/10" />
              <div className="flex-1 space-y-3 py-2">
                <div className="h-5 w-2/3 animate-pulse rounded bg-ink/10" />
                <div className="h-4 w-24 animate-pulse rounded bg-ink/10" />
              </div>
            </div>
          ))}
        </div>
        <div className="h-72 animate-pulse rounded bg-ink/10" />
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
