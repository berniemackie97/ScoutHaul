"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  Activity,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Keyboard,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label, Notice, Textarea, formatCurrency } from "@overhaul/ui";
import { NativeSelect } from "@/components/native-select";
import { ApprovedTaskActions } from "@/features/coverage/listing-change";
import {
  filterAndSortRecommendations,
  parseProposalsJson,
  type SortMode,
} from "@/features/evaluation/evaluation-model";
import {
  applyEvaluationProposals,
  approveRecommendation,
  batchTriageRecommendations,
  bulkApproveRecommendations,
  dismissRecommendation,
  fetchWorkflowPrompt,
  refreshEvaluation,
  snoozeRecommendation,
  updateEvaluationPolicy,
  type EvaluationActionResult,
  type PolicyRequest,
  type ProposalResult,
} from "./actions";
import { RecommendationCard } from "./recommendation-card";

type EvaluationResponse = components["schemas"]["InventoryEvaluationResponseDto"];
type TaskOutcome = components["schemas"]["EvaluationTaskOutcomeDto"];
type TabKey = "review" | "execution" | "agents" | "policy";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function EvaluationBoard({ data, minAgeDays }: { data: EvaluationResponse; minAgeDays: number }) {
  const summary = data.summary;
  const recommendations = useMemo(() => data.recommendations ?? [], [data.recommendations]);
  const accounts = useMemo(() => data.accounts ?? [], [data.accounts]);
  const workflowPrompts = data.workflowPrompts ?? [];
  const policy = data.policy;

  const [tab, setTab] = useState<TabKey>("review");
  const [query, setQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState("All");
  const [catFilter, setCatFilter] = useState("All");
  const [vetFilter, setVetFilter] = useState<"all" | "clean" | "warn">("all");
  const [sortMode, setSortMode] = useState<SortMode>("priority");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [reviewedSession, setReviewedSession] = useState(0);
  const [focusIndex, setFocusIndex] = useState(0);
  const [recentTasks, setRecentTasks] = useState<TaskOutcome[]>(data.recentTasks ?? []);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyingId, setCopyingId] = useState<string | null>(null);
  const [jsonInput, setJsonInput] = useState("");
  const [preview, setPreview] = useState<ProposalResult | null>(null);
  const [outcome, setOutcome] = useState<EvaluationActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const [policyForm, setPolicyForm] = useState<PolicyRequest>({
    agingDays: policy?.agingDays ?? 30,
    staleDays: policy?.staleDays ?? 60,
    agedDays: policy?.agedDays ?? 90,
    agingMarkdownPercent: policy?.agingMarkdownPercent ?? 10,
    staleMarkdownPercent: policy?.staleMarkdownPercent ?? 15,
    agedMarkdownPercent: policy?.agedMarkdownPercent ?? 25,
    repriceCooldownDays: policy?.repriceCooldownDays ?? 14,
    minProfitMarginPercent: policy?.minProfitMarginPercent ?? 15,
    minNetProfitDollars: policy?.minNetProfitDollars ?? 3,
    maxSingleDropPercent: policy?.maxSingleDropPercent ?? 35,
    autoApproveSafeMarkdowns: policy?.autoApproveSafeMarkdowns ?? false,
    autoApproveDelistsOnSold: policy?.autoApproveDelistsOnSold ?? false,
  });

  useEffect(() => {
    setRecentTasks(data.recentTasks ?? []);
  }, [data.recentTasks]);

  // Live 5s polling on Execution tab while any task is still Approved or Open.
  const hasActiveTasks = recentTasks.some((t) => t.status === "Approved" || t.status === "Open");
  useEffect(() => {
    if (tab !== "execution" || !hasActiveTasks) return;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/inventory/evaluation/tasks", { cache: "no-store" });
        if (res.ok) setRecentTasks((await res.json()) as TaskOutcome[]);
      } catch {
        // Keep current task list; retry next tick.
      }
    };
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [tab, hasActiveTasks]);

  const feeByAccount = useMemo(
    () => new Map(accounts.map((a) => [a.id ?? "", a.estimatedFeePercent ?? 0])),
    [accounts],
  );
  const channelNames = useMemo(
    () => [...new Set(recommendations.map((r) => r.channel).filter((c): c is string => Boolean(c)))].sort(),
    [recommendations],
  );

  const filteredRecs = useMemo(
    () =>
      filterAndSortRecommendations(recommendations, {
        query,
        channel: channelFilter,
        category: catFilter,
        vetting: vetFilter,
        sort: sortMode,
        hiddenIds,
      }),
    [recommendations, query, channelFilter, catFilter, vetFilter, sortMode, hiddenIds],
  );

  const clampedFocus = filteredRecs.length === 0 ? 0 : Math.min(focusIndex, filteredRecs.length - 1);
  const vettedCleanIds = filteredRecs.filter((r) => r.vettingPassed && r.id).map((r) => r.id!);
  const selectedIds = filteredRecs.filter((r) => r.id && selected.has(r.id)).map((r) => r.id!);

  const hideOptimistically = (id: string) => {
    setHiddenIds((prev) => new Set(prev).add(id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setReviewedSession((n) => n + 1);
  };

  const restoreOptimistic = (id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setReviewedSession((n) => Math.max(0, n - 1));
  };

  // Linear/Superhuman-style keyboard triage on Tab 1: J/K move, A approve, S snooze 14d, X dismiss.
  useEffect(() => {
    if (tab !== "review" || filteredRecs.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      const target = filteredRecs[clampedFocus];
      if (key === "j") {
        event.preventDefault();
        setFocusIndex((idx) => Math.min(filteredRecs.length - 1, idx + 1));
      } else if (key === "k") {
        event.preventDefault();
        setFocusIndex((idx) => Math.max(0, idx - 1));
      } else if (target?.id && key === "a") {
        event.preventDefault();
        const id = target.id;
        hideOptimistically(id);
        startTransition(async () => {
          const res = await approveRecommendation(id);
          if (!res.ok) restoreOptimistic(id);
          setOutcome(res);
        });
      } else if (target?.id && key === "s") {
        event.preventDefault();
        const id = target.id;
        hideOptimistically(id);
        startTransition(async () => {
          const res = await snoozeRecommendation(id, 14);
          if (!res.ok) restoreOptimistic(id);
          setOutcome(res);
        });
      } else if (target?.id && key === "x") {
        event.preventDefault();
        const id = target.id;
        hideOptimistically(id);
        startTransition(async () => {
          const res = await dismissRecommendation(id);
          if (!res.ok) restoreOptimistic(id);
          setOutcome(res);
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, filteredRecs, clampedFocus]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const runRefresh = () => {
    startTransition(async () => {
      setHiddenIds(new Set());
      setOutcome(await refreshEvaluation());
    });
  };

  const runBulkApprove = (ids: string[], vettedOnly: boolean) => {
    ids.forEach(hideOptimistically);
    startTransition(async () => {
      const res = await bulkApproveRecommendations(ids, vettedOnly);
      if (!res.ok) ids.forEach(restoreOptimistic);
      setOutcome(res);
    });
  };

  const runBulkTriage = (ids: string[], action: "Snooze" | "Dismiss") => {
    ids.forEach(hideOptimistically);
    startTransition(async () => {
      const res = await batchTriageRecommendations(ids, action, 14);
      if (!res.ok) ids.forEach(restoreOptimistic);
      setOutcome(res);
    });
  };

  const handleImport = (dryRun: boolean, stageForReview: boolean) => {
    const parsed = parseProposalsJson(jsonInput);
    if ("error" in parsed) {
      setOutcome({ ok: false, message: parsed.error });
      return;
    }

    startTransition(async () => {
      const res = await applyEvaluationProposals(parsed.proposals, parsed.sourceAgent, dryRun, stageForReview);
      setOutcome(res);
      setPreview(res.result ?? null);
      if (!dryRun && res.ok) {
        setJsonInput("");
        if (stageForReview) {
          setHiddenIds(new Set());
          setTab("review");
        }
      }
    });
  };

  const copyPromptOnDemand = async (focusId: string) => {
    setCopyingId(focusId);
    try {
      const fetched = await fetchWorkflowPrompt(focusId, minAgeDays);
      if (!fetched.ok) {
        setOutcome({ ok: false, message: fetched.message });
        return;
      }
      await navigator.clipboard.writeText(fetched.prompt);
      setCopiedId(focusId);
      setTimeout(() => setCopiedId(null), 3000);
    } catch {
      setOutcome({ ok: false, message: "Could not copy to clipboard." });
    } finally {
      setCopyingId(null);
    }
  };

  const savePolicy = () => {
    startTransition(async () => {
      setOutcome(await updateEvaluationPolicy(policyForm));
    });
  };

  const liveQueueCount = Math.max(0, recommendations.length - hiddenIds.size);

  return (
    <div className="space-y-6">
      {/* KPI summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <p className="text-muted-foreground text-xs">Guided review queue</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{liveQueueCount}</p>
          <p className="text-muted-foreground text-xs">
            {summary?.vettedCleanCount ?? 0} vetted clean · {reviewedSession > 0 ? `${reviewedSession} triaged now` : `${summary?.warningCount ?? 0} warnings`}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-muted-foreground text-xs">Inventory aging</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {summary?.agingCount ?? 0} / {summary?.staleCount ?? 0} / {summary?.agedCount ?? 0}
          </p>
          <p className="text-muted-foreground text-xs">
            {policyForm.agingDays}d · {policyForm.staleDays}d · {policyForm.agedDays}+d
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-muted-foreground text-xs">Active stock evaluated</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{summary?.totalEvaluated ?? 0}</p>
          <p className="text-muted-foreground text-xs">
            Capital: {formatCurrency(summary?.capitalTiedUp ?? 0, { maximumFractionDigits: 0 })}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-muted-foreground text-xs">Open opportunities</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {(summary?.suggestedPriceDrops ?? 0) + (summary?.suggestedCrossPosts ?? 0) + (summary?.suggestedDelists ?? 0)}
          </p>
          <p className="text-muted-foreground text-xs">
            {summary?.suggestedPriceDrops ?? 0} price · {summary?.suggestedCrossPosts ?? 0} post · {summary?.suggestedDelists ?? 0} delist
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-muted-foreground text-xs">30-day execution outcomes</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{summary?.completedTasksLast30d ?? 0} done</p>
          <p className="text-success text-xs font-medium">{summary?.soldAfterTaskLast30d ?? 0} sold after update</p>
        </Card>
      </div>

      {/* Tabs + Primary Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <nav aria-label="Evaluation workspace sections" className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "review", label: `Guided Review (${liveQueueCount})`, icon: ShieldCheck },
              { id: "execution", label: `Execution & Outcomes (${recentTasks.length})`, icon: Activity },
              { id: "agents", label: "External Agents ($0 API)", icon: Sparkles },
              { id: "policy", label: "Policy & Guardrails", icon: Sliders },
            ] as const
          ).map((entry) => {
            const Icon = entry.icon;
            const active = tab === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => setTab(entry.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition ${
                  active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" />
                {entry.label}
              </button>
            );
          })}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={runRefresh}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
            Run Vetted Evaluation
          </Button>
          {tab === "review" && vettedCleanIds.length > 0 && (
            <Button type="button" size="sm" disabled={pending} onClick={() => runBulkApprove(vettedCleanIds, true)}>
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
              Approve all vetted clean ({vettedCleanIds.length})
            </Button>
          )}
        </div>
      </div>

      {outcome && <Notice tone={outcome.ok ? "success" : "destructive"}>{outcome.message}</Notice>}

      {/* TAB 1: GUIDED REVIEW QUEUE */}
      {tab === "review" && (
        <div className="space-y-4">
          {/* Search + Platform + Sort + Keyboard legend */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute left-2.5 top-2.5 h-4 w-4" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search item, rationale, platform…"
                aria-label="Search recommendations"
                className="h-9 pl-8 text-sm"
              />
            </div>
            <NativeSelect
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              aria-label="Filter by marketplace"
              className="h-9 w-auto text-xs"
            >
              <option value="All">All platforms</option>
              {channelNames.map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              aria-label="Sort recommendations"
              className="h-9 w-auto text-xs"
            >
              <option value="priority">Sort: Priority</option>
              <option value="oldest">Sort: Oldest first</option>
              <option value="confidence">Sort: Highest confidence</option>
              <option value="profit">Sort: Highest est. profit</option>
              <option value="markdown">Sort: Largest price drop</option>
            </NativeSelect>
            <span className="text-muted-foreground hidden items-center gap-1 text-[11px] xl:inline-flex">
              <Keyboard className="h-3.5 w-3.5" /> J/K move · A approve · S snooze · X dismiss
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: "All", label: "All" },
                { key: "Pricing", label: "Pricing" },
                { key: "Copy", label: "Copy & Quality" },
                { key: "CrossPost", label: "Cross-post" },
                { key: "Delist", label: "Delist" },
                { key: "Agents", label: "From External Agents" },
              ].map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setCatFilter(pill.key)}
                  className={`h-8 rounded-full border px-3 text-xs font-medium ${
                    catFilter === pill.key ? "bg-foreground text-background" : "hover:bg-muted"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  { key: "all", label: "All vetting" },
                  { key: "clean", label: "Vetted clean" },
                  { key: "warn", label: "Has warnings" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setVetFilter(pill.key)}
                  className={`h-8 rounded-full border px-3 text-xs ${
                    vetFilter === pill.key ? "bg-primary/15 border-primary font-medium" : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {/* Sticky batch action bar when items are selected */}
          {selectedIds.length > 0 && (
            <div className="bg-card sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 shadow-sm">
              <span className="text-sm font-medium">{selectedIds.length} selected</span>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" disabled={pending} onClick={() => runBulkApprove(selectedIds, false)}>
                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Approve selected
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => runBulkTriage(selectedIds, "Snooze")}>
                  <Clock className="mr-1.5 h-3.5 w-3.5" /> Snooze 14d
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => runBulkTriage(selectedIds, "Dismiss")}>
                  <X className="mr-1.5 h-3.5 w-3.5" /> Dismiss
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </div>
            </div>
          )}

          {filteredRecs.length === 0 ? (
            <Card className="space-y-3 p-8 text-center">
              <p className="font-medium">
                {reviewedSession > 0 ? `All caught up! You triaged ${reviewedSession} item${reviewedSession === 1 ? "" : "s"} this session.` : "No pending recommendations match this filter."}
              </p>
              <p className="text-muted-foreground mx-auto max-w-md text-sm">
                Click <strong>Run Vetted Evaluation</strong> to scan your active inventory against sold comps, eBay listing quality signals,
                aging rules, and channel sales velocity — or import proposals from Claude, Gemini, ChatGPT, or Grok in the External Agents tab.
              </p>
              <div className="flex justify-center gap-2 pt-1">
                <Button type="button" size="sm" disabled={pending} onClick={runRefresh}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Run Vetted Evaluation
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setTab("agents")}>
                  <Sparkles className="mr-1.5 h-3.5 w-3.5" /> Use External Agent ($0)
                </Button>
              </div>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredRecs.map((rec, index) => (
                <div key={rec.id} onClick={() => setFocusIndex(index)}>
                  <RecommendationCard
                    rec={rec}
                    feePercent={feeByAccount.get(rec.channelAccountId ?? "") ?? 0}
                    policy={policy}
                    selected={Boolean(rec.id && selected.has(rec.id))}
                    focused={index === clampedFocus}
                    onToggleSelect={toggleSelect}
                    onOptimisticHide={hideOptimistically}
                    onRestore={restoreOptimistic}
                    onHandled={setOutcome}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: LIVE EXECUTION & OUTCOMES */}
      {tab === "execution" && (
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">Listing Execution Queue &amp; 60-Day Outcomes</h2>
                {hasActiveTasks && <Badge variant="info">Live · refreshes every 5s</Badge>}
              </div>
              <p className="text-muted-foreground text-xs">
                Watch approved Auto &amp; Assisted tasks execute in real time and track which updates converted into sales.
              </p>
            </div>
            <Link href="/sync" className="text-brand-600 text-xs font-medium hover:underline">
              Configure Assisted vs Auto per account →
            </Link>
          </div>
          {recentTasks.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">No listing tasks in the last 60 days.</p>
          ) : (
            <ul className="mt-4 divide-y">
              {recentTasks.map((task) => (
                <li key={task.taskId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link href={`/inventory/${task.inventoryItemId}?tab=channels`} className="font-medium hover:underline">
                        {task.itemTitle}
                      </Link>
                      <Badge variant="outline">{task.action}</Badge>
                      <Badge variant={task.executionMode === "Auto" ? "info" : "secondary"}>{task.executionMode}</Badge>
                      <Badge
                        variant={
                          task.status === "Done"
                            ? "success"
                            : task.status === "Open"
                              ? "info"
                              : task.status === "Cancelled"
                                ? "outline"
                                : "warning"
                        }
                      >
                        {task.status}
                      </Badge>
                      {task.soldSinceTask && <Badge variant="success">Sold after update</Badge>}
                      {task.source && task.source !== "Operator" && <Badge variant="secondary">{task.source}</Badge>}
                    </div>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {task.accountName} ({task.channel})
                      {task.price != null ? ` · ${formatCurrency(task.price)}` : ""}
                      {task.updatedTitle ? " · title updated" : ""}
                      {task.updatedDescription ? " · description updated" : ""}
                      {task.rationale ? ` · ${task.rationale}` : ""}
                      {task.message ? ` · ${task.message}` : ""}
                    </p>
                  </div>
                  {(task.status === "Approved" || task.status === "Open") && (
                    <div className="flex items-center gap-2">
                      <ApprovedTaskActions taskId={task.taskId ?? ""} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {/* TAB 3: EXTERNAL AGENTS ($0 API COST) */}
      {tab === "agents" && (
        <div className="space-y-6">
          <div className="grid gap-3 md:grid-cols-2">
            {workflowPrompts.map((wf) => {
              const id = wf.id ?? "full-audit";
              return (
                <Card key={id} className="flex flex-col justify-between p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-semibold">{wf.title}</h3>
                      <Badge variant="secondary">{wf.itemCount} items</Badge>
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">{wf.description}</p>
                  </div>
                  <div className="mt-4">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={copyingId === id}
                      onClick={() => void copyPromptOnDemand(id)}
                    >
                      {copiedId === id ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <ClipboardCopy className="mr-1.5 h-3.5 w-3.5" />}
                      {copyingId === id
                        ? "Building live brief…"
                        : copiedId === id
                          ? "Copied for Claude / Gemini / ChatGPT / Grok"
                          : "Copy workflow prompt + live data"}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Import &amp; Vet External Agent Proposals</CardTitle>
              <CardDescription>
                Paste the JSON response from Claude, Gemini, ChatGPT, or Grok. HaulScout runs every proposal through your cost/margin floor,
                cooldown, and character-limit guardrails and stages them into the Guided Review tab with Before → After diffs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                value={jsonInput}
                onChange={(event) => setJsonInput(event.target.value)}
                rows={6}
                placeholder='{"sourceAgent":"Claude","proposals":[{"inventoryItemId":"...","channel":"eBay","action":"Update","price":39,"title":"...","rationale":"..."}]}'
                aria-label="Agent proposals JSON"
                className="font-mono text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={pending || !jsonInput.trim()} onClick={() => handleImport(true, true)}>
                  Preview &amp; vet (dry run)
                </Button>
                <Button type="button" size="sm" disabled={pending || !jsonInput.trim()} onClick={() => handleImport(false, true)}>
                  <Upload className="mr-1.5 h-3.5 w-3.5" /> Stage to Guided Review (Recommended)
                </Button>
                <Button type="button" size="sm" variant="ghost" disabled={pending || !jsonInput.trim()} onClick={() => handleImport(false, false)}>
                  Approve directly to queue
                </Button>
              </div>

              {preview && (preview.previews?.length ?? 0) > 0 && (
                <div className="bg-muted/30 space-y-2 rounded-lg border p-3 text-xs">
                  <p className="font-medium">Vetting preview ({preview.previews!.length})</p>
                  <ul className="divide-y">
                    {preview.previews!.map((row) => (
                      <li key={`${row.index}-${row.inventoryItemId}`} className="flex flex-wrap items-start justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <span className="font-medium">{row.itemTitle}</span> · {row.action} on {row.accountName ?? row.channel ?? "?"}
                          {row.price != null ? ` · ${formatCurrency(row.price)}` : ""}
                          {row.estimatedProfit != null ? ` · est. profit ${formatCurrency(row.estimatedProfit)} (${row.estimatedMarginPercent}%)` : ""}
                          {row.title ? ` · title: “${row.title}”` : ""}
                          {row.rationale ? <p className="text-muted-foreground">{row.rationale}</p> : null}
                          {row.reason ? <p className="text-destructive">{row.reason}</p> : null}
                          {(row.guardrailWarnings?.length ?? 0) > 0 && (
                            <p className="text-warning">{row.guardrailWarnings!.join(" · ")}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={row.vettingPassed ? "success" : "warning"}>
                            {row.vettingPassed ? `Vetted ${row.confidenceScore}%` : "Warning"}
                          </Badge>
                          <Badge variant={row.accepted ? "info" : "destructive"}>{row.accepted ? "Valid" : "Refused"}</Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Terminal className="h-4 w-4" /> Local CLI Agent Scaling (Claude Code · Codex · Gemini CLI · Cron)
              </CardTitle>
              <CardDescription>
                Run evaluations from your own machine using your existing coding/chat subscriptions and a paired device token — zero server AI API costs.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <pre className="bg-muted overflow-x-auto rounded-lg p-3 text-xs">
{`# 1. Refresh deterministic vetted recommendations on a schedule
HAULSCOUT_API_URL=https://scouthaul-production.up.railway.app \\
HAULSCOUT_AGENT_TOKEN=<paired-token> \\
  node scripts/agent-evaluate.mjs refresh

# 2. Export a focused prompt brief on demand (aged-pricing | copy-seo | cross-post | full-audit)
node scripts/agent-evaluate.mjs export --focus full-audit --out brief.txt

# 3. Stage your agent's proposals into Guided Review (server-vetted with diffs & guardrails)
node scripts/agent-evaluate.mjs stage proposals.json --source "Claude"`}
              </pre>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4: POLICY & GUARDRAILS */}
      {tab === "policy" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Evaluation Policy &amp; Safety Guardrails</CardTitle>
            <CardDescription>
              These rules govern both HaulScout&rsquo;s built-in evaluator and the server-side vetting checks applied to every external agent proposal.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="agingDays">Aging threshold (days)</Label>
                <Input id="agingDays" type="number" min={7} value={policyForm.agingDays} onChange={(e) => setPolicyForm({ ...policyForm, agingDays: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staleDays">Stale threshold (days)</Label>
                <Input id="staleDays" type="number" min={14} value={policyForm.staleDays} onChange={(e) => setPolicyForm({ ...policyForm, staleDays: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agedDays">Aged clearance threshold (days)</Label>
                <Input id="agedDays" type="number" min={30} value={policyForm.agedDays} onChange={(e) => setPolicyForm({ ...policyForm, agedDays: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agingMd">Aging markdown (%)</Label>
                <Input id="agingMd" type="number" min={0} max={60} value={policyForm.agingMarkdownPercent} onChange={(e) => setPolicyForm({ ...policyForm, agingMarkdownPercent: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staleMd">Stale markdown (%)</Label>
                <Input id="staleMd" type="number" min={0} max={70} value={policyForm.staleMarkdownPercent} onChange={(e) => setPolicyForm({ ...policyForm, staleMarkdownPercent: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agedMd">Aged markdown (%)</Label>
                <Input id="agedMd" type="number" min={0} max={80} value={policyForm.agedMarkdownPercent} onChange={(e) => setPolicyForm({ ...policyForm, agedMarkdownPercent: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cooldown">Repricing cooldown (days)</Label>
                <Input id="cooldown" type="number" min={1} max={180} value={policyForm.repriceCooldownDays} onChange={(e) => setPolicyForm({ ...policyForm, repriceCooldownDays: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="minMargin">Min net margin floor (%)</Label>
                <Input id="minMargin" type="number" min={0} max={90} value={policyForm.minProfitMarginPercent} onChange={(e) => setPolicyForm({ ...policyForm, minProfitMarginPercent: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="minProfit">Min net profit floor ($)</Label>
                <Input id="minProfit" type="number" min={0} step="0.5" value={policyForm.minNetProfitDollars} onChange={(e) => setPolicyForm({ ...policyForm, minNetProfitDollars: Number(e.target.value) })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="maxDrop">Max single-step drop guardrail (%)</Label>
                <Input id="maxDrop" type="number" min={5} max={80} value={policyForm.maxSingleDropPercent} onChange={(e) => setPolicyForm({ ...policyForm, maxSingleDropPercent: Number(e.target.value) })} />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <p className="font-medium">Opt-in Auto-Approval Guardrails</p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={policyForm.autoApproveDelistsOnSold} onChange={(e) => setPolicyForm({ ...policyForm, autoApproveDelistsOnSold: e.target.checked })} />
                <span>Auto-approve delists when an item sells on another platform (prevents double-sells)</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={policyForm.autoApproveSafeMarkdowns} onChange={(e) => setPolicyForm({ ...policyForm, autoApproveSafeMarkdowns: e.target.checked })} />
                <span>Auto-approve vetted-clean markdowns (confidence ≥ 75%, zero guardrail warnings) on refresh</span>
              </label>
            </div>

            <Button type="button" disabled={pending} onClick={savePolicy}>
              Save Policy &amp; Guardrails
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
