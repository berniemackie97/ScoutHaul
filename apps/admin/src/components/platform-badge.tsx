import { cn } from "@overhaul/ui";

interface PlatformMeta {
  short: string;
  label: string;
  accent: string;
}

const PLATFORMS: Record<string, PlatformMeta> = {
  ebay: { short: "eB", label: "eBay", accent: "bg-blue-50 text-blue-700 ring-blue-200/80" },
  poshmark: { short: "PM", label: "Poshmark", accent: "bg-rose-50 text-rose-700 ring-rose-200/80" },
  depop: { short: "DP", label: "Depop", accent: "bg-red-50 text-red-700 ring-red-200/80" },
  vinted: { short: "VN", label: "Vinted", accent: "bg-teal-50 text-teal-700 ring-teal-200/80" },
  "facebook marketplace": { short: "FB", label: "Facebook", accent: "bg-indigo-50 text-indigo-700 ring-indigo-200/80" },
  facebook: { short: "FB", label: "Facebook", accent: "bg-indigo-50 text-indigo-700 ring-indigo-200/80" },
  mercari: { short: "MC", label: "Mercari", accent: "bg-violet-50 text-violet-700 ring-violet-200/80" },
  storefront: { short: "SF", label: "Storefront", accent: "bg-emerald-50 text-emerald-700 ring-emerald-200/80" },
  "direct / local": { short: "DL", label: "Direct", accent: "bg-slate-100 text-slate-700 ring-slate-200/80" },
};

export function platformMeta(platform: string | null | undefined): PlatformMeta {
  const key = (platform ?? "").trim().toLowerCase();
  if (key in PLATFORMS) return PLATFORMS[key]!;
  const clean = (platform ?? "MP").trim();
  const initials = clean
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return {
    short: initials || "MP",
    label: clean || "Marketplace",
    accent: "bg-slate-100 text-slate-700 ring-slate-200/80",
  };
}

export function PlatformMark({
  platform,
  size = "md",
  className,
}: {
  platform: string | null | undefined;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const meta = platformMeta(platform);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg font-mono font-semibold tracking-tight ring-1 ring-inset",
        size === "sm" && "h-6 w-6 text-[10px]",
        size === "md" && "h-9 w-9 text-xs",
        size === "lg" && "h-10 w-10 text-xs",
        meta.accent,
        className,
      )}
    >
      {meta.short}
    </span>
  );
}

export function PlatformPill({
  platform,
  className,
}: {
  platform: string | null | undefined;
  className?: string;
}) {
  const meta = platformMeta(platform);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        meta.accent,
        className,
      )}
    >
      {meta.label}
    </span>
  );
}
