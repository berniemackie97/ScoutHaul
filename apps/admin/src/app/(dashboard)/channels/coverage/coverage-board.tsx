"use client";

import Link from "next/link";
import { Fragment, useState, useTransition } from "react";
import { Badge, Button, Notice, formatCurrency } from "@overhaul/ui";
import { ItemPhoto } from "@/components/item-photo";
import { safely, type ActionOutcome } from "@/lib/safe-action";
import { approveListings, decideCoverage } from "@/features/coverage/actions";
import { cellLabel, cellOn, gapTargets, isOpenGap, type CoverageAccount, type CoverageItem, type CoverageTarget } from "@/features/coverage/coverage-model";
import { ListingChange } from "@/features/coverage/listing-change";

/**
 * One account at a time can be worked in bulk; across all of them each item shows every account and opens the one
 * chosen in place. The list is a dense table so a page of gaps can be scanned without a card per item.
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
              className={`focus-visible:ring-ring inline-flex min-h-9 items-center gap-2 rounded-full border px-4 text-sm focus-visible:outline-none focus-visible:ring-2 ${active ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            >
              {entry.displayName}
              {entry.missingCount !== undefined && <span className="tabular-nums opacity-75">{entry.missingCount}</span>}
            </Link>
          );
        })}
      </nav>

      {account && choosable.length > 0 && (
        <div className="bg-card sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border p-3">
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

      {items.length > 0 ? (
        <div className="bg-card overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground border-b text-left text-xs uppercase tracking-wide">
              <tr>
                {account ? <th className="w-10 px-3 py-2" /> : null}
                <th className="px-3 py-2 font-medium">Item</th>
                <th className="px-3 py-2 text-right font-medium">Price</th>
                {accounts.map((entry) => (
                  <th key={entry.id} className="px-3 py-2 font-medium">{entry.displayName}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => {
                const id = item.id ?? "";
                const openAccount = opened?.item === id ? accounts.find((entry) => entry.id === opened.account) : undefined;
                const openCell = openAccount ? cellOn(item, openAccount.id) : undefined;
                const canChoose = choosable.some((entry) => entry.id === item.id);
                return (
                  <Fragment key={id}>
                    <tr className="hover:bg-muted/30">
                      {account ? (
                        <td className="px-3 py-2">
                          {canChoose ? (
                            <input type="checkbox" aria-label={`Choose ${item.title}`} checked={chosen.has(id)} onChange={() => toggle(id)} />
                          ) : null}
                        </td>
                      ) : null}
                      <td className="px-3 py-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <ItemPhoto src={item.thumbnailUrl} width={40} height={40} className="rounded" />
                          <div className="min-w-0">
                            <Link href={`/inventory/${id}?tab=channels`} className="block truncate font-medium hover:underline">
                              {item.title}
                            </Link>
                            {(item.blockers?.length ?? 0) > 0 && (
                              <p className="text-warning truncate text-xs">Not ready to post: {item.blockers!.join(" ")}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatCurrency(item.price ?? 0)}</td>
                      {accounts.map((entry) => {
                        const cell = cellOn(item, entry.id);
                        if (!cell) return <td key={entry.id} className="text-muted-foreground px-3 py-2">—</td>;
                        const label = cellLabel(cell);
                        const active = openAccount?.id === entry.id;
                        return (
                          <td key={entry.id} className="px-3 py-2">
                            <button
                              type="button"
                              aria-expanded={active}
                              onClick={() => setOpened(active ? null : { item: id, account: entry.id ?? "" })}
                              className={`rounded-full ${active ? "ring-copper/40 ring-2" : ""}`}
                            >
                              <Badge variant={label.tone}>{label.text}</Badge>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                    {openAccount && openCell ? (
                      <tr>
                        <td colSpan={(account ? 3 : 2) + accounts.length} className="bg-muted/20 px-4 py-3">
                          <ListingChange
                            key={`${id}:${openAccount.id}`}
                            itemId={id}
                            accountId={openAccount.id ?? ""}
                            channel={openAccount.channel ?? ""}
                            cell={openCell}
                            price={openCell.price ?? item.price ?? 0}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
