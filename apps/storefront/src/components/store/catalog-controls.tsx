"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { CATALOG_SORTS, parseCatalogSort, type CatalogSort } from "@/lib/catalog";

function buildHref(pathname: string, current: URLSearchParams, patch: Record<string, string | undefined>) {
  const query = new URLSearchParams(current.toString());
  for (const [key, value] of Object.entries(patch)) {
    if (value) query.set(key, value);
    else query.delete(key);
  }
  query.delete("page");
  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
}

export function SortControl() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const value = parseCatalogSort(searchParams.get("sort")) ?? "featured";
  return (
    <label className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-slate">
      Sort
      <select
        aria-label="Sort products"
        value={value}
        onChange={(event) => {
          const sort = event.target.value as CatalogSort;
          router.push(buildHref(pathname, searchParams, { sort: sort === "featured" ? undefined : sort }));
        }}
        className="border border-rule bg-background px-3 py-2 text-[11px] uppercase tracking-[0.16em] text-ink outline-none focus:border-copper"
      >
        {CATALOG_SORTS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CatalogSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(initialQuery);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setValue(initialQuery), [initialQuery]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const navigate = (term: string) =>
    router.push(buildHref(pathname, searchParams, { q: term.trim() || undefined }));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        navigate(value);
      }}
      className="flex items-center gap-2 border border-rule bg-background px-3 py-2 transition-colors focus-within:border-copper"
      role="search"
    >
      <Search className="h-4 w-4 text-slate" aria-hidden />
      <input
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => navigate(next), 350);
        }}
        placeholder="Search the floor…"
        aria-label="Search products"
        className="w-44 bg-transparent text-sm text-ink outline-none placeholder:text-slate/60"
      />
    </form>
  );
}
