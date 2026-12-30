"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Input } from "@overhaul/ui";
import { nextSearchParams } from "./list-search-params";

const DEBOUNCE_MS = 280;

/**
 * The search box for a list page.
 *
 * The query lives in the URL so a filtered view can be bookmarked, shared and reloaded. Typing
 * updates the address after a short pause; Enter applies immediately; the × clears. Paging resets
 * so a search never lands on page 4 of the previous results.
 */
export function ListSearch({
  defaultValue,
  placeholder,
  children,
}: {
  defaultValue?: string;
  placeholder: string;
  /** Extra filter controls; they stay in the URL with the query. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(defaultValue ?? "");
  const skipDebounce = useRef(true);

  useEffect(() => {
    setValue(defaultValue ?? "");
    skipDebounce.current = true;
  }, [defaultValue]);

  const apply = (next: string) => {
    const params = nextSearchParams(searchParams.toString(), next);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };

  useEffect(() => {
    if (skipDebounce.current) {
      skipDebounce.current = false;
      return;
    }
    const timer = setTimeout(() => apply(value), DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // apply reads the latest search params; listing them keeps the debounce honest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <form
      className="bg-card grid gap-3 rounded-lg border p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
      onSubmit={(event) => {
        event.preventDefault();
        apply(value);
      }}
    >
      <label className="relative">
        <span className="sr-only">{placeholder}</span>
        <Search className="text-muted-foreground absolute left-3 top-3 h-4 w-4" aria-hidden />
        <Input
          name="q"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          className="pl-9 pr-9"
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear search"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute right-2 top-2.5 rounded p-0.5 focus-visible:outline-none focus-visible:ring-2"
            onClick={() => {
              setValue("");
              apply("");
            }}
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </label>
      {children}
      <button
        type="submit"
        className="bg-brand-600 hover:bg-brand-700 focus-visible:ring-ring h-10 rounded-lg px-5 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2"
      >
        Apply
      </button>
    </form>
  );
}

/** The dashed panel a list shows when it has nothing, with somewhere to go next. */
export function ListEmpty({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-muted/20 text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
      {children}
    </div>
  );
}

/** A page's title block, so the heading hierarchy is the same on every screen. */
export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="text-muted-foreground text-sm">{eyebrow}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-muted-foreground mt-1 max-w-3xl text-sm">{description}</p> : null}
      </div>
      {action}
    </header>
  );
}
