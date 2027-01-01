import type { SelectHTMLAttributes } from "react";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "@overhaul/ui";

/** A native select drawn like the searchable pickers, so a form's dropdowns read as one set. */
export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...props}
        className={cn(
          "border-input bg-card focus-visible:ring-ring h-9 w-full appearance-none rounded-lg border pl-3 pr-8 text-sm shadow-sm transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      />
      <ChevronsUpDown className="text-muted-foreground pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" aria-hidden />
    </div>
  );
}
