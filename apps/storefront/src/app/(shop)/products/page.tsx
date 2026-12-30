import Link from "next/link";
import { redirect } from "next/navigation";
import { X } from "lucide-react";
import { ProductCard } from "@/components/store/product-card";
import { Reveal } from "@/components/ui/reveal";
import { CatalogPager } from "@/components/store/catalog-pager";
import { CatalogSearch, SortControl } from "@/components/store/catalog-controls";
import { getListings, getCategories, parseCatalogSort } from "@/lib/catalog";

export const revalidate = 60;

export const metadata = {
  title: "Shop the floor",
  description: "Quality secondhand furniture, electronics, tools and finds — each one inspected and graded straight.",
  alternates: { canonical: "/products" },
};

function pillClass(active: boolean) {
  return [
    "border px-4 py-2 font-mono text-[11px] uppercase tracking-[0.16em] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper",
    active ? "border-ink bg-ink text-background" : "border-rule text-slate hover:border-ink/40 hover:text-ink",
  ].join(" ");
}

type SearchParams = {
  category?: string;
  q?: string;
  page?: string;
  sort?: string;
  maxPrice?: string;
  featured?: string;
};

export default async function ProductsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const requested = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const sort = parseCatalogSort(sp.sort);
  const maxPriceRaw = Number(sp.maxPrice);
  const maxPrice = sp.maxPrice && Number.isFinite(maxPriceRaw) && maxPriceRaw > 0 ? maxPriceRaw : undefined;
  const featured = sp.featured === "true" ? true : undefined;

  const [{ items, page, pageCount, total }, categories] = await Promise.all([
    getListings({ category: sp.category, search: sp.q, page: requested, sort, maxPrice, featured }),
    getCategories(),
  ]);

  const hrefFor = (patch: Partial<Record<keyof SearchParams, string | undefined>>, targetPage?: number) => {
    const query = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      category: sp.category, q: sp.q, sort, maxPrice: maxPrice?.toString(), featured: featured ? "true" : undefined, ...patch,
    };
    for (const [key, value] of Object.entries(merged)) if (value) query.set(key, value);
    if (targetPage && targetPage > 1) query.set("page", String(targetPage));
    const text = query.toString();
    return text ? `/products?${text}` : "/products";
  };
  const href = (target: number) => hrefFor({}, target);

  if (items.length === 0 && total > 0) redirect(href(pageCount));
  const activeCat = categories.find((c) => c.slug === sp.category);
  const eyebrow = sp.q ? `Results for “${sp.q}”` : activeCat ? activeCat.name : "The catalogue";

  const chips: { label: string; clearHref: string }[] = [
    ...(activeCat ? [{ label: activeCat.name, clearHref: hrefFor({ category: undefined }) }] : []),
    ...(sp.q ? [{ label: `“${sp.q}”`, clearHref: hrefFor({ q: undefined }) }] : []),
    ...(maxPrice != null ? [{ label: `Under $${maxPrice}`, clearHref: hrefFor({ maxPrice: undefined }) }] : []),
    ...(featured ? [{ label: "Staff picks", clearHref: hrefFor({ featured: undefined }) }] : []),
    ...(sort ? [{ label: `Sort: ${sort.replace("_", " ")}`, clearHref: hrefFor({ sort: undefined }) }] : []),
  ];

  return (
    <div className="mx-auto max-w-7xl px-6 py-12 md:py-16">
      <Reveal className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-copper">{eyebrow}</p>
          <h1 className="mt-2 font-heading text-[clamp(2.5rem,5vw,4rem)] font-semibold tracking-[-0.02em] text-ink">The floor</h1>
        </div>
        <span className="font-mono text-[11px] uppercase tabular-nums tracking-[0.18em] text-slate/60">
          {total} {total === 1 ? "lot" : "lots"} live{pageCount > 1 ? ` · page ${page} of ${pageCount}` : ""}
        </span>
      </Reveal>

      <div className="flex flex-wrap items-center gap-2 py-7">
        <Link href="/products" className={pillClass(!sp.category && !sp.q)}>
          All
        </Link>
        {categories.map((cat) => (
          <Link key={cat.slug} href={hrefFor({ category: cat.slug })} className={pillClass(sp.category === cat.slug)}>
            {cat.name}
          </Link>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <SortControl />
          <CatalogSearch initialQuery={sp.q ?? ""} />
        </div>
      </div>

      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 pb-7" aria-label="Active filters">
          {chips.map((chip) => (
            <Link
              key={chip.label}
              href={chip.clearHref}
              className="inline-flex items-center gap-1.5 border border-copper/40 bg-copper/[0.06] px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink transition-colors hover:border-copper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
            >
              {chip.label}
              <X className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">Clear filter {chip.label}</span>
            </Link>
          ))}
          <Link href="/products" className="font-mono text-[11px] uppercase tracking-[0.14em] text-slate underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper">
            Clear all
          </Link>
        </div>
      ) : null}

      {items.length > 0 && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-12 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item, i) => (
            <Reveal key={item.id} delay={(i % 4) * 70}>
              <ProductCard item={item} priority={i < 4} />
            </Reveal>
          ))}
        </div>
      )}

      <CatalogPager page={page} pageCount={pageCount} href={href} />

      {items.length === 0 && (
        <div className="bg-surface px-6 py-24 text-center ring-1 ring-rule">
          <p className="font-heading text-2xl text-ink">Nothing matches that yet.</p>
          <p className="mt-2 text-sm text-slate">
            New finds land regularly. Try another category, or{" "}
            <Link href="/products" className="text-copper underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper">
              browse everything
            </Link>
            .
          </p>
        </div>
      )}
    </div>
  );
}
