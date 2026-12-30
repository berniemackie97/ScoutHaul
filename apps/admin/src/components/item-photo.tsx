"use client";

import { useState } from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "@overhaul/ui";

/**
 * A fixed-size thumbnail that never shifts the row around it.
 *
 * Width and height are declared on the image so the browser can reserve the box before the file
 * arrives; a missing or broken URL falls back to the same box with an icon, so a 404 cannot collapse
 * the layout either.
 */
export function ItemPhoto({
  src,
  alt = "",
  width,
  height,
  priority = false,
  fill = false,
  className,
}: {
  src?: string | null;
  alt?: string;
  width: number;
  height: number;
  /** Above-the-fold hero photos load immediately; everything else waits until it is near the viewport. */
  priority?: boolean;
  /** Fill the parent instead of locking to the declared pixel size — used by the photo grid. */
  fill?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const show = Boolean(src) && !failed;

  return (
    <span
      className={cn("bg-muted inline-flex shrink-0 items-center justify-center overflow-hidden", fill && "h-full w-full", className)}
      style={fill ? undefined : { width, height }}
    >
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src!}
          alt={alt}
          width={width}
          height={height}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <ImageIcon className="text-muted-foreground h-5 w-5" aria-hidden />
      )}
    </span>
  );
}
