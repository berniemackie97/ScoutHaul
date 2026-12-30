"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import { BadgeCheck, ChevronLeft, ChevronRight } from "lucide-react";

type ProductGalleryProps = {
  title: string;
  sku?: string;
  /** Absolute photo URLs (thumbnail endpoint). The gallery derives full-resolution URLs itself. */
  images: string[];
};

/** The photo endpoint serves a small thumbnail by default; `?size=full` returns the original upload. The main
 * display must always use the original — a thumbnail stretched into the hero box is what "blurry" looks like. */
function fullSize(url: string) {
  return `${url}${url.includes("?") ? "&" : "?"}size=full`;
}

/**
 * PDP image gallery: one large display, thumbnails swap it in place (never navigate away — a shopper mid-decision
 * should not be dumped into a raw image tab). Main display renders the full-resolution original, letterboxed rather
 * than cropped, because on a graded one-of-one item the photo IS the condition report — cropping it hides exactly
 * what the buyer needs to see.
 *
 * Keyboard: Left/Right arrows (and Home/End) move between photos when the stage or a thumbnail has focus.
 * Touch: a horizontal swipe on the stage moves one photo. The stage keeps a stable 4:5 box so swapping
 * photos never shifts layout (CLS 0).
 */
export function ProductGallery({ title, sku, images }: ProductGalleryProps) {
  const [selected, setSelected] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const current = images[selected] ?? images[0];
  const count = images.length;

  const goTo = useCallback(
    (index: number) => {
      if (count === 0) return;
      setSelected(((index % count) + count) % count);
    },
    [count],
  );
  const goPrev = useCallback(() => goTo(selected - 1), [goTo, selected]);
  const goNext = useCallback(() => goTo(selected + 1), [goTo, selected]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    } else if (event.key === "Home") {
      event.preventDefault();
      goTo(0);
    } else if (event.key === "End") {
      event.preventDefault();
      goTo(count - 1);
    }
  };

  const onTouchEnd = (event: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = event.changedTouches[0]?.clientX;
    if (endX === undefined) return;
    const dx = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) goNext();
    else goPrev();
  };

  return (
    <div className="relative">
      {/* Certification seal */}
      <div
        aria-hidden
        className="absolute -left-4 -top-5 z-20 flex h-24 w-24 -rotate-[14deg] flex-col items-center justify-center rounded-full border-2 border-copper bg-ink text-center shadow-elev-lg"
      >
        <span className="absolute inset-1.5 rounded-full border border-dashed border-copper/40" />
        <span className="font-mono text-[8px] uppercase tracking-[0.16em] text-copper">Inspected</span>
        <BadgeCheck className="my-0.5 h-5 w-5 text-copper" aria-hidden />
        <span className="font-mono text-[8px] uppercase tracking-[0.16em] text-copper">& Graded</span>
      </div>

      <div
        role="group"
        aria-roledescription="carousel"
        aria-label={`${title} photos`}
        tabIndex={count > 1 ? 0 : -1}
        onKeyDown={onKeyDown}
        onTouchStart={(event) => {
          touchStartX.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={onTouchEnd}
        className="relative aspect-[4/5] overflow-hidden bg-surface ring-1 ring-rule focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
      >
        {current ? (
          <Image
            key={current}
            src={fullSize(current)}
            alt={`${title} — photo ${selected + 1} of ${count}`}
            fill
            sizes="(max-width: 1024px) 100vw, 50vw"
            className="object-contain"
            priority={selected === 0}
            fetchPriority={selected === 0 ? "high" : "low"}
            loading={selected === 0 ? "eager" : "lazy"}
            decoding="async"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="font-heading text-[9rem] text-ink/[0.06]">OT</span>
          </div>
        )}
        {sku ? (
          <span className="absolute right-4 top-4 font-mono text-[11px] uppercase tabular-nums tracking-[0.18em] text-slate/60">
            {sku}
          </span>
        ) : null}
        {count > 1 ? (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous photo"
              className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center bg-ink/70 text-background backdrop-blur-sm transition-colors hover:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next photo"
              className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center bg-ink/70 text-background backdrop-blur-sm transition-colors hover:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
            <span
              aria-live="polite"
              className="absolute bottom-4 left-4 bg-ink/70 px-2 py-1 font-mono text-[11px] tabular-nums tracking-[0.14em] text-background backdrop-blur-sm"
            >
              {selected + 1} / {count}
            </span>
          </>
        ) : null}
        <span aria-hidden className="absolute bottom-4 right-4 h-6 w-6 border-b-2 border-r-2 border-copper/60" />
      </div>

      {count > 1 ? (
        <div className="mt-3 grid grid-cols-4 gap-3 sm:grid-cols-5" role="group" aria-label="Choose a photo">
          {images.map((src, index) => (
            <button
              key={src}
              type="button"
              onClick={() => setSelected(index)}
              onKeyDown={onKeyDown}
              aria-label={`View photo ${index + 1} of ${count}`}
              aria-current={index === selected ? "true" : undefined}
              aria-pressed={index === selected}
              className={`relative aspect-square overflow-hidden bg-surface ring-1 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper ${
                index === selected ? "ring-2 ring-copper" : "ring-rule hover:ring-ink/30"
              }`}
            >
              <Image
                src={src}
                alt=""
                fill
                sizes="120px"
                loading="lazy"
                decoding="async"
                className="object-cover"
              />
              <span className="sr-only">{index === selected ? "Currently shown. " : ""}{`Photo ${index + 1}`}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
