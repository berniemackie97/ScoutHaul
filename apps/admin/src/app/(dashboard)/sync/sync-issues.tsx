"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Check, ChevronDown, ChevronRight, Clock, Loader2, RotateCcw } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Badge, Button, Card, Notice } from "@overhaul/ui";
import { PlatformPill } from "@/components/platform-badge";
import { When } from "@/components/when";
import { isOpen, type SyncScanRequest } from "@/features/sync/sync-model";
import { safely } from "@/lib/safe-action";
import { loadIssueSnapshot, resolveIssue, resolveIssueGroup, retryIssue, type IssueActionResult } from "./issue-actions";

type IssueGroup = components["schemas"]["SyncIssueGroupDto"];
type Issue = components["schemas"]["SyncIssueDto"];

const groupKey = (group: IssueGroup) => `${group.platform}:${group.code}`;

function canRetryByCode(code: string | null | undefined, accountName: string | null | undefined): boolean {
  if (!accountName) return false;
  return (
    code !== "CANCELLED_AFTER_SALE" &&
    code !== "ORDER_AMOUNTS" &&
    code !== "REFUND_IMPORT_REQUIRED" &&
    code !== "PARTIAL_SCAN"
  );
}

function actionLinkFor(
  code: string | null | undefined,
  issue: Issue,
): { href: string; label: string; primary?: boolean } | null {
  if (code === "CANCELLED_AFTER_SALE") {
    return { href: "/imports/orders", label: "Settle cancellation", primary: true };
  }
  if (code === "REFUND_IMPORT_REQUIRED") {
    return { href: "/imports", label: "Import report", primary: true };
  }
  const ref = issue.externalReference?.trim();
  if (!ref) return null;
  if (issue.loop === "Sales" || code === "ORDER_AMOUNTS" || code === "REJECTED") {
    return {
      href: `/orders?q=${encodeURIComponent(ref)}`,
      label: "Inspect order",
      primary: code === "ORDER_AMOUNTS",
    };
  }
  return null;
}

/**
 * Compact, context-aware attention queue for open sync issues, organized cleanly by group so
 * each issue kind has its own unambiguous "Resolve all" control and context-aware primary action.
 */
export function SyncIssues({
  groups,
  requests = [],
  onRetryQueued,
}: {
  groups: IssueGroup[];
  requests?: SyncScanRequest[];
  onRetryQueued?: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [result, setResult] = useState<IssueActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  if (groups.length === 0) {
    return null;
  }

  const totalCount = groups.reduce((total, entry) => total + (entry.count ?? 0), 0);
  const hasBlocked = groups.some((entry) => entry.severity === "Error");

  const run = (action: () => Promise<IssueActionResult>, afterOk?: () => void) =>
    startTransition(async () => {
      const outcome = await safely(action);
      setResult(outcome);
      if (outcome.ok) afterOk?.();
    });

  return (
    <section aria-labelledby="sync-issues" className="space-y-2.5">
      <Card className={`overflow-hidden border-l-2 ${hasBlocked ? "border-l-destructive" : "border-l-amber-500"}`}>
        <div className="bg-muted/35 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`h-4 w-4 ${hasBlocked ? "text-destructive" : "text-warning"}`}
              aria-hidden
            />
            <h2 id="sync-issues" className="text-sm font-semibold">
              Needs attention
            </h2>
            <Badge variant={hasBlocked ? "destructive" : "warning"} className="tabular-nums">
              {totalCount}
            </Badge>
          </div>
          <span className="text-muted-foreground text-xs">
            {groups.length} {groups.length === 1 ? "category" : "categories"}
          </span>
        </div>

        <div className="divide-y">
          {groups.map((entry) => {
            const blocked = entry.severity === "Error";
            return (
              <div key={groupKey(entry)}>
                {/* Group Subheader — keeps Resolve All unmistakably scoped to this platform + issue kind */}
                <div className="bg-muted/20 flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      aria-hidden
                      className={`h-2 w-2 shrink-0 rounded-full ${blocked ? "bg-destructive" : "bg-amber-500"}`}
                    />
                    <PlatformPill platform={entry.platform} />
                    <span className="text-xs font-semibold text-foreground">{entry.title}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">({entry.count})</span>
                  </div>
                  {(entry.count ?? 0) > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      disabled={pending}
                      onClick={() => run(() => resolveIssueGroup(entry.platform ?? "", entry.code ?? "", false))}
                    >
                      Resolve all ({entry.count})
                    </Button>
                  ) : null}
                </div>

                <ul className="divide-y">
                  {(entry.issues ?? []).map((item) => {
                    const isOpenRow = expandedId === item.id;
                    const link = actionLinkFor(entry.code, item);
                    const retryAllowed = canRetryByCode(entry.code, item.accountName);
                    const liveScan = requests.find(
                      (req) =>
                        isOpen(req) &&
                        req.accountName === item.accountName &&
                        req.loop === item.loop,
                    );
                    const retryRequested = Boolean(item.note?.startsWith("Retry requested"));

                    return (
                      <li key={item.id} className="bg-card">
                        <div className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                          <button
                            type="button"
                            aria-expanded={isOpenRow}
                            onClick={() => setExpandedId(isOpenRow ? null : item.id ?? null)}
                            className="group flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            <span className="text-muted-foreground mt-0.5 shrink-0">
                              {isOpenRow ? (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                {item.externalReference ? (
                                  <span className="bg-muted/70 text-foreground rounded px-1.5 py-0.5 font-mono text-xs font-medium">
                                    {item.externalReference}
                                  </span>
                                ) : null}
                                <span className="text-foreground/90 line-clamp-1 text-xs font-medium">
                                  {item.message}
                                </span>
                                {(item.attempts ?? 1) > 1 ? (
                                  <span className="text-muted-foreground text-[11px] tabular-nums">
                                    · seen {item.attempts}×
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-muted-foreground/80 mt-0.5 text-[11px]">
                                {[item.accountName ?? "File import", item.step].filter(Boolean).join(" · ")} ·{" "}
                                <When value={item.createdAt} />
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-6 sm:pl-2">
                            {link ? (
                              <Button
                                asChild
                                size="sm"
                                variant={link.primary ? "default" : "outline"}
                                className="h-7 px-2.5 text-xs"
                              >
                                <Link href={link.href}>
                                  {link.label}
                                  <ArrowUpRight className="h-3 w-3" aria-hidden />
                                </Link>
                              </Button>
                            ) : null}

                            {retryAllowed ? (
                              liveScan?.status === "Running" ? (
                                <Badge variant="info" className="h-7 px-2.5 text-xs">
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                                  Scanning…
                                </Badge>
                              ) : liveScan || retryRequested ? (
                                <Badge variant="secondary" className="h-7 px-2.5 text-xs">
                                  <Clock className="h-3 w-3" aria-hidden />
                                  Retry queued
                                </Badge>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={link?.primary ? "outline" : "default"}
                                  className="h-7 px-2.5 text-xs"
                                  disabled={pending}
                                  onClick={() => run(() => retryIssue(item.id!), onRetryQueued)}
                                >
                                  <RotateCcw className="h-3 w-3" aria-hidden />
                                  Retry scan
                                </Button>
                              )
                            ) : null}

                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2.5 text-xs"
                              disabled={pending}
                              onClick={() => run(() => resolveIssue(item.id!, false, ""))}
                            >
                              <Check className="h-3 w-3" aria-hidden />
                              Resolve
                            </Button>
                          </div>
                        </div>

                        {isOpenRow ? (
                          <IssueInlineDetail group={entry} issue={item} pending={pending} run={run} />
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      {result ? <Notice tone={result.ok ? "success" : "destructive"}>{result.message}</Notice> : null}
    </section>
  );
}

function IssueInlineDetail({
  group,
  issue,
  pending,
  run,
}: {
  group: IssueGroup;
  issue: Issue;
  pending: boolean;
  run: (action: () => Promise<IssueActionResult>) => void;
}) {
  const [note, setNote] = useState("");
  const [kept, setKept] = useState<{ detail: string | null; snapshot: string | null } | null>(null);
  const [loading, startLoading] = useTransition();

  return (
    <div className="bg-muted/25 space-y-3 border-t px-4 py-3.5 pl-10 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="font-mono">{group.code}</span>
        {issue.fix ? (
          <span className="text-foreground">
            <strong>Next step:</strong> {issue.fix}
          </span>
        ) : null}
        {issue.externalReference && issue.loop === "Sales" ? (
          <Link
            href="/imports/orders"
            className="text-foreground font-medium underline underline-offset-4 hover:opacity-80"
          >
            Check unmatched orders in Imports →
          </Link>
        ) : null}
      </div>

      {issue.note ? <p className="text-muted-foreground text-xs">{issue.note}</p> : null}

      {issue.detail || issue.hasSnapshot ? (
        <details
          className="bg-card rounded-lg border px-3 py-2 text-xs"
          onToggle={(event) => {
            if ((event.target as HTMLDetailsElement).open && !kept) {
              startLoading(async () =>
                setKept(
                  await loadIssueSnapshot(issue.id!).catch(() => ({
                    detail: "Could not load technical detail. Try again.",
                    snapshot: null,
                  })),
                ),
              );
            }
          }}
        >
          <summary className="cursor-pointer font-medium text-foreground">
            Technical detail{issue.hasSnapshot ? " & captured snapshot" : ""}
          </summary>
          {loading ? <p className="text-muted-foreground mt-2">Loading…</p> : null}
          {kept?.detail ? (
            <pre className="bg-muted/50 mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded p-2 font-mono text-[11px]">
              {kept.detail}
            </pre>
          ) : null}
          {kept?.snapshot ? (
            <pre className="bg-muted/50 mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded p-2 font-mono text-[11px]">
              {kept.snapshot}
            </pre>
          ) : null}
        </details>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="border-input bg-card focus-visible:ring-ring h-8 flex-1 rounded-md border px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2"
          placeholder="Optional resolution note…"
          aria-label="Resolution note"
        />
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={pending}
            onClick={() => run(() => resolveIssue(issue.id!, false, note))}
          >
            Resolve with note
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive h-8 text-xs"
            disabled={pending}
            onClick={() => run(() => resolveIssue(issue.id!, true, note))}
          >
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  );
}
