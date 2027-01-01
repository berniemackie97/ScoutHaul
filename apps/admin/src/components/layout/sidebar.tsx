"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, LogOut, Package2, X } from "lucide-react";
import { useState } from "react";
import { cn, Button } from "@overhaul/ui";
import { CommandPaletteTrigger } from "@/components/search/command-palette-trigger";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Granted } from "@/lib/permissions";
import type { Operator } from "@/lib/session";
import { isActiveHref, visibleGroups } from "./navigation";

/**
 * Below lg the sidebar is an off-canvas drawer (fixed, slides in over a backdrop, controlled by `mobileOpen`); at lg+
 * it is the in-flow, collapsible rail. `collapsed` is a desktop-only concept — its label-hiding is applied with `lg:`
 * prefixes so the mobile drawer always shows full labels.
 */
export function Sidebar({
  operator,
  granted,
  mobileOpen = false,
  onClose,
  onOpenSearch,
}: {
  /** Who is signed in. Null only if the session could not be read — the footer then says so. */
  operator: Operator | null;
  granted: Granted;
  mobileOpen?: boolean;
  onClose?: () => void;
  onOpenSearch: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);

  async function handleSignOut() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/sign-in");
    router.refresh();
  }

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={onClose} aria-hidden />}

      <aside
        className={cn(
          "bg-card border-border/80 flex flex-col border-r print:hidden",
          // mobile: off-canvas drawer
          "fixed inset-y-0 left-0 z-50 w-[264px] max-w-[85vw] transition-transform duration-200",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          // desktop: static, in-flow, collapsible rail
          "lg:static lg:z-auto lg:max-w-none lg:translate-x-0 lg:shrink-0 lg:transition-[width]",
          collapsed ? "lg:w-[68px]" : "lg:w-[236px]"
        )}
      >
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border/70 px-3.5 pt-[env(safe-area-inset-top)]">
          <Link
            href="/"
            onClick={onClose}
            className={cn("flex items-center gap-2.5", collapsed && "lg:hidden")}
          >
            <div className="bg-primary flex h-7 w-7 items-center justify-center rounded-lg shadow-sm">
              <Package2 className="text-primary-foreground h-3.5 w-3.5" />
            </div>
            <div>
              <p className="text-[13px] font-semibold leading-none tracking-tight">HaulScout</p>
              <p className="text-muted-foreground mt-0.5 text-[10px] font-medium leading-none">Operator Console</p>
            </div>
          </Link>
          {/* Desktop collapse toggle */}
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground hidden h-7 w-7 lg:flex"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </Button>
          {/* Mobile close */}
          <Button variant="ghost" size="icon" className="h-8 w-8 lg:hidden" onClick={onClose} aria-label="Close menu">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Search — the fastest way to anywhere, so it sits above everything it can reach. */}
        <div className={cn("shrink-0 px-2.5 pt-3", collapsed && "lg:flex lg:justify-center")}>
          {collapsed ? (
            <>
              <CommandPaletteTrigger compact onOpen={onOpenSearch} className="hidden lg:flex" />
              <CommandPaletteTrigger onOpen={onOpenSearch} className="lg:hidden" />
            </>
          ) : (
            <CommandPaletteTrigger onOpen={onOpenSearch} />
          )}
        </div>

        {/* Nav */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
          {visibleGroups(granted).map((group) => (
            <div key={group.label} className="space-y-0.5">
              <p
                className={cn(
                  "text-muted-foreground/75 mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em]",
                  collapsed && "lg:hidden"
                )}
              >
                {group.label}
              </p>
              {group.items.map((item) => {
                const isActive = isActiveHref(pathname, item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onClose}
                    className={cn(
                      "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isActive
                        ? "bg-primary/[0.07] text-foreground font-semibold"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground font-medium",
                      collapsed && "lg:justify-center lg:px-2"
                    )}
                    title={collapsed ? item.name : undefined}
                  >
                    {isActive && !collapsed ? (
                      <span className="bg-primary absolute inset-y-1.5 left-0 w-[2.5px] rounded-r-full" aria-hidden />
                    ) : null}
                    <item.icon className={cn("h-4 w-4 shrink-0 transition-colors", isActive ? "text-foreground" : "text-muted-foreground/80 group-hover:text-foreground")} />
                    <span className={cn("truncate", collapsed && "lg:hidden")}>{item.name}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="border-border/70 shrink-0 border-t p-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]">
          <div className={cn("flex items-center gap-2.5", collapsed && "lg:justify-center lg:gap-0")}>
            <div
              className="bg-primary/10 text-foreground flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-1 ring-inset ring-primary/15"
              title={operator ? `${operator.name}${operator.email && operator.email !== operator.name ? ` · ${operator.email}` : ""}` : undefined}
              aria-hidden
            >
              {operator?.initials ?? "?"}
            </div>
            <div className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}>
              <p className="truncate text-xs font-semibold leading-tight" title={operator?.name ?? undefined}>
                {operator?.organization ?? operator?.name ?? "Account unavailable"}
              </p>
              <p className="text-muted-foreground mt-0.5 truncate text-[11px] leading-tight" title={operator?.email ?? undefined}>
                {operator?.email ?? operator?.name ?? "Could not read the session"}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className={cn("text-muted-foreground hover:text-foreground h-7 w-7 shrink-0", collapsed && "lg:hidden")}
              onClick={handleSignOut}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}
