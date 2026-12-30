import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ProductCard } from "@/components/store/product-card";
import { Reveal } from "@/components/ui/reveal";
import { getCategories, getCategoriesStrict, getListings } from "@/lib/catalog";

export const revalidate = 60;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const categories = await getCategories();
  const category = categories.find((c) => c.slug === slug);
  if (!category) return { title: "Not found" };
  return {
    title: category.name,
    description: `Browse ${category.name} on the floor — inspected, graded straight, and priced fair.`,
    alternates: { canonical: `/products?category=${slug}` },
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const requestedPage = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
  const [categories, { items, total, page, pageCount }] = await Promise.all([
    getCategoriesStrict(),
    getListings({ category: slug, page: requestedPage }),
  ]);
  const category = categories.find((c) => c.slug === slug);
  if (!category) notFound();

  const pageHref = (target: number) => (target <= 1 ? `/categories/${slug}` : `/categories/${slug}?page=${target}`);
  if (items.length === 0 && total > 0 && page > pageCount) {
    redirect(pageHref(pageCount));
  }

  return (
    <div className="mx-auto max-w-7xl px-6 py-12 md:py-16">
      <Reveal className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-copper">Department</p>
          <h1 className="mt-2 font-heading text-[clamp(2.5rem,5vw,4rem)] font-semibold tracking-[-0.02em] text-ink">{category.name}</h1>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-[11px] uppercase tabular-nums tracking-[0.18em] text-slate/60">
            {total} {total === 1 ? "lot" : "lots"} live
          </span>
          <Link
            href={`/products?category=${slug}`}
            className="font-mono text-[11px] uppercase tracking-[0.18em] text-copper underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
          >
            Sort &amp; filter
          </Link>
        </div>
      </Reveal>
      {items.length > 0 ? (
        <>
          <div className="mt-10 grid grid-cols-2 gap-x-6 gap-y-12 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item, i) => (
              <Reveal key={item.id} delay={(i % 4) * 70}>
                <ProductCard item={item} priority={i < 4} />
              </Reveal>
            ))}
          </div>
          {pageCount > 1 ? (
            <nav
              aria-label="Category pagination"
              className="mt-12 flex items-center justify-between border-t border-rule pt-6 font-mono text-[11px] uppercase tracking-[0.18em]"
            >
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className="text-ink transition-colors hover:text-copper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper">
                  ← Previous
                </Link>
              ) : (
                <span className="text-slate/35">← Previous</span>
              )}
              <span className="text-slate/65">
                Page {page} of {pageCount}
              </span>
              {page < pageCount ? (
                <Link href={pageHref(page + 1)} className="text-ink transition-colors hover:text-copper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper">
                  Next →
                </Link>
              ) : (
                <span className="text-slate/35">Next →</span>
              )}
            </nav>
          ) : null}
        </>
      ) : (
        <div className="mt-10 bg-surface px-6 py-24 text-center ring-1 ring-rule">
          <p className="font-heading text-2xl text-ink">Nothing here yet.</p>
          <p className="mt-2 text-sm text-slate">
            <Link href="/products" className="text-copper underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper">Browse everything</Link>
          </p>
        </div>
      )}
    </div>
  );
}
