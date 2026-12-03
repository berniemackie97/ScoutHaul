"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge, Button, Card, Notice, formatCurrency } from "@overhaul/ui";
import { safely, type ActionOutcome } from "@/lib/safe-action";
import { approveListings, decideCoverage } from "@/features/coverage/actions";
import { cellLabel, cellOn, gapTargets, isOpenGap, type CoverageAccount, type CoverageItem, type CoverageTarget } from "@/features/coverage/coverage-model";
import { ListingChange } from "@/features/coverage/listing-change";

/**
 * One account at a time can be worked in bulk; across all of them each item shows every account and opens the one
 * chosen in place.
 */
export function CoverageBoard({ accounts, items, accountId, search }: { accounts: CoverageAccount[]; items: CoverageItem[]; accountId?: string; search?: string }) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<{ item: string; account: string } | null>(null);
  const [outcome, setOutcome] = useState<ActionOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const account = accounts.find((entry) => entry.id === accountId);
  const targets = account ? gapTargets(items, chosen, account.id ?? "") : [];
  const choosable = account ? items.filter((item) => { const cell = cellOn(item, account.id); return cell !== undefined && isOpenGap(cell); }) : [];

  const href = (id?: string) => {
    const params = new URLSearchParams();
    if (id) params.set("account", id);
    if (search) params.set("q", search);
    return `/channels/coverage${params.size > 0 ? `?${params}` : ""}`;
  };
  const run = (action: (targets: CoverageTarget[]) => Promise<ActionOutcome>) =>
    startTransition(async () => {
      const result = await safely(() => action(targets));
      setOutcome(result);
      if (result.ok) setChosen(new Set());
    });
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };

  return (
    <div className="space-y-4">
      <nav aria-label="Account" className="flex flex-wrap gap-2">
        {[{ id: undefined, displayName: "All accounts", missingCount: undefined }, ...accounts].map((entry) => {
          const active = entry.id === accountId;
          return (
            <Link
              key={entry.id ?? "all"}
              href={href(entry.id)}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-4 text-sm ${active ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            >
              {entry.displayName}
              {entry.missingCount !== undefined && <span className="tabular-nums opacity-75">{entry.missingCount}</span>}
            </Link>
          );
        })}
      </nav>

      {account && choosable.length > 0 && (
        <div className="bg-card sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border p-3">
          <label className="flex min-h-9 items-center gap-2 px-1 text-sm">
            <input
              type="checkbox"
              checked={choosable.every((item) => chosen.has(item.id ?? ""))}
              onChange={(event) => setChosen(event.target.checked ? new Set(choosable.map((item) => item.id ?? "")) : new Set())}
            />
            {targets.length > 0 ? `${targets.length} chosen` : "Choose all on this page"}
          </label>
          <Button
            type="button"
            size="sm"
            disabled={pending || targets.length === 0 || !account.canAssist}
            title={account.canAssist ? undefined : `HaulScout cannot open ${account.channel} listings yet.`}
            onClick={() => run((list) => approveListings(list.map((target) => ({ ...target, action: "Post" as const }))))}
          >
            Approve posting
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={pending || targets.length === 0} onClick={() => run((list) => decideCoverage("AlreadyListed", list))}>
            Already listed
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending || targets.length === 0} onClick={() => run((list) => decideCoverage("NotHere", list))}>
            Not here
          </Button>
        </div>
      )}
      {outcome && <Notice tone={outcome.ok ? "success" : "destructive"}>{outcome.message}</Notice>}

      <ul className="space-y-2">
        {items.map((item) => {
          const id = item.id ?? "";
          const openAccount = opened?.item === id ? accounts.find((entry) => entry.id === opened.account) : undefined;
          const openCell = openAccount ? cellOn(item, openAccount.id) : undefined;
          return (
            <li key={id}>
              <Card className="p-4">
                <div className="flex items-start gap-3">
                  {choosable.some((entry) => entry.id === item.id) && (
                    <input type="checkbox" className="mt-1" aria-label={`Choose ${item.title}`} checked={chosen.has(id)} onChange={() => toggle(id)} />
                  )}
                  {item.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="bg-muted h-12 w-12 shrink-0 rounded" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <Link href={`/inventory/${id}?tab=channels`} className="truncate text-sm font-medium hover:underline">
                        {item.title}
                      </Link>
                      <span className="text-sm tabular-nums">{formatCurrency(item.price ?? 0)}</span>
                    </div>
                    {(item.blockers?.length ?? 0) > 0 && <p className="text-warning mt-1 text-xs">Not ready to post: {item.blockers!.join(" ")}</p>}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {accounts.map((entry) => {
                        const cell = cellOn(item, entry.id);
                        if (!cell) return null;
                        const label = cellLabel(cell);
                        const active = openAccount?.id === entry.id;
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            aria-expanded={active}
                            onClick={() => setOpened(active ? null : { item: id, account: entry.id ?? "" })}
                            className={`rounded-full ${active ? "ring-copper/40 ring-2" : ""}`}
                          >
                            <Badge variant={label.tone}>
                              {entry.displayName} · {label.text}
                            </Badge>
                          </button>
                        );
                      })}
                    </div>
                    {openAccount && openCell && (
                      <ListingChange
                        key={`${id}:${openAccount.id}`}
                        itemId={id}
                        accountId={openAccount.id ?? ""}
                        channel={openAccount.channel ?? ""}
                        cell={openCell}
                        price={openCell.price ?? item.price ?? 0}
                      />
                    )}
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
