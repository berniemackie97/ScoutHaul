"use client";

import Image from "next/image";
import Link from "next/link";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { imageUrl, money, type Cart } from "@/lib/commerce";

type CartLine = Cart["lines"][number];

export function CartLineRow({
  line,
  busy,
  disabled,
  onRemove,
}: {
  line: CartLine;
  busy: boolean;
  disabled: boolean;
  onRemove: (storeListingId: string) => void;
}) {
  return (
    <article className="grid gap-4 p-4 sm:grid-cols-[7rem_1fr_auto] sm:p-5">
      <Link
        href={`/products/${line.slug}`}
        className="relative aspect-square overflow-hidden bg-surface ring-1 ring-rule focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
        aria-label={line.title}
      >
        {line.imageUrl ? (
          <Image
            src={imageUrl(line.imageUrl)!}
            alt=""
            fill
            sizes="112px"
            loading="lazy"
            decoding="async"
            className="object-cover"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center font-heading text-4xl text-ink/[0.06]">OT</span>
        )}
      </Link>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/products/${line.slug}`}
            className="font-heading text-xl font-medium text-ink transition-colors hover:text-copper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
          >
            {line.title}
          </Link>
          {!line.isAvailable ? (
            <span className="bg-red-500/10 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-red-700">
              Unavailable
            </span>
          ) : null}
        </div>
        <p className="mt-2 font-mono text-sm tabular-nums text-slate">{money(line.unitPrice)}</p>
        {!line.isAvailable ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            This item is no longer purchasable. Remove it before checkout.
          </p>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => onRemove(line.storeListingId)}
        disabled={busy || disabled}
        aria-label={`Remove ${line.title} from cart`}
        className="inline-flex h-10 items-center justify-center gap-2 border border-rule px-3 text-sm font-semibold text-slate transition-colors hover:border-red-500/40 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper disabled:cursor-not-allowed disabled:opacity-60 sm:self-start"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
        Remove
      </button>
    </article>
  );
}
