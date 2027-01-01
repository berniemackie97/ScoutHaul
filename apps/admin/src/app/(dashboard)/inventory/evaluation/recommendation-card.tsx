"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { AlertTriangle, CheckCircle2, Clock, Pencil, ShieldCheck, X } from "lucide-react";
import { Badge, Button, Card, Input, Notice, Textarea, formatCurrency } from "@overhaul/ui";
import { ItemPhoto } from "@/components/item-photo";
import { NativeSelect } from "@/components/native-select";
import { useListingOpener } from "@/features/coverage/use-listing-opener";
import {
  computeLiveEconomics,
  formatPriceDelta,
  type EvaluationPolicy,
  type Recommendation,
} from "@/features/evaluation/evaluation-model";
import {
  approveRecommendation,
  dismissRecommendation,
  snoozeRecommendation,
  type EvaluationActionResult,
  type ExecutionMode,
} from "./actions";

export type { Recommendation };

const AGE_TONES: Record<string, "secondary" | "info" | "warning" | "destructive"> = {
  Fresh: "secondary",
  Aging: "info",
  Stale: "warning",
  Aged: "destructive",
};

const CATEGORY_LABELS: Record<string, string> = {
  Pricing: "Pricing",
  CopyRefresh: "Copy & SEO",
  CrossPost: "Cross-post",
  Delist: "Delist",
  QualityFix: "Quality fix",
};

export function RecommendationCard({
  rec,
  feePercent = 0,
  policy,
  compact = false,
  selected = false,
  focused = false,
  onToggleSelect,
  onOptimisticHide,
  onRestore,
  onHandled,
}: {
  rec: Recommendation;
  feePercent?: number;
  policy?: EvaluationPolicy | null;
  compact?: boolean;
  selected?: boolean;
  focused?: boolean;
  onToggleSelect?: (id: string) => void;
  onOptimisticHide?: (id: string) => void;
  onRestore?: (id: string) => void;
  onHandled?: (outcome: EvaluationActionResult) => void;
}) {
  const { open, ready } = useListingOpener();
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState(rec.suggestedPrice != null ? String(rec.suggestedPrice) : "");
  const [title, setTitle] = useState(rec.suggestedTitle ?? "");
  const [description, setDescription] = useState(rec.suggestedDescription ?? "");
  const [mode, setMode] = useState<"" | ExecutionMode>("");
  const [outcome, setOutcome] = useState<EvaluationActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  const id = rec.id ?? "";
  const titleMax = rec.channelTitleMaxLength ?? 80;
  const effectiveTitle = title.trim();
  const titleOver = effectiveTitle.length > titleMax;
  const numericPrice = price.trim() === "" ? null : Number(price);
  const priceInvalid = numericPrice !== null && (!Number.isFinite(numericPrice) || numericPrice <= 0);
  const effectiveMode = mode || rec.defaultExecutionMode || "Assisted";

  // Live economics recalculate on every keystroke while editing!
  const priceEdited = editing && numericPrice !== rec.suggestedPrice;
  const live = priceEdited
    ? computeLiveEconomics({
        price: numericPrice,
        currentPrice: rec.currentPrice,
        purchasePrice: rec.purchasePrice,
        feePercent,
        policy,
      })
    : null;

  const shownNet = live ? live.netProceeds : rec.estimatedNetProceeds ?? null;
  const shownProfit = live ? live.profit : rec.estimatedProfit ?? null;
  const shownMargin = live ? live.marginPercent : rec.estimatedMarginPercent ?? null;
  const shownPrice = priceEdited ? numericPrice : rec.suggestedPrice ?? null;
  const deltaText = formatPriceDelta(rec.currentPrice, shownPrice);
  const warnings = [
    ...(priceEdited ? live?.warnings ?? [] : rec.guardrailWarnings ?? []),
    ...(titleOver ? [`Title (${effectiveTitle.length} chars) exceeds ${rec.channel}'s ${titleMax}-char limit.`] : []),
  ];
  const isClean = warnings.length === 0 && (priceEdited ? true : Boolean(rec.vettingPassed));
  const evidence = rec.evidence ?? [];

  const handleApprove = () => {
    onOptimisticHide?.(id);
    startTransition(async () => {
      const res = await approveRecommendation(id, {
        price: numericPrice,
        title: effectiveTitle || null,
        description: description.trim() || null,
        executionMode: mode || undefined,
      });
      if (!res.ok) {
        onRestore?.(id);
        setOutcome(res);
        onHandled?.(res);
        return;
      }

      if (res.taskId && effectiveMode === "Assisted" && ready) {
        const opened = await open(res.taskId);
        onHandled?.({ ok: opened.ok, message: opened.message });
      } else {
        onHandled?.(res);
      }
    });
  };

  const handleSnooze = () => {
    onOptimisticHide?.(id);
    startTransition(async () => {
      const res = await snoozeRecommendation(id, 14);
      if (!res.ok) {
        onRestore?.(id);
        setOutcome(res);
      }
      onHandled?.(res);
    });
  };

  const handleDismiss = () => {
    onOptimisticHide?.(id);
    startTransition(async () => {
      const res = await dismissRecommendation(id);
      if (!res.ok) {
        onRestore?.(id);
        setOutcome(res);
      }
      onHandled?.(res);
    });
  };

  const titleFillPct = Math.min(100, Math.round(((effectiveTitle.length || (rec.suggestedTitle?.length ?? 0)) / titleMax) * 100));

  return (
    <Card
      className={`p-4 transition ${
        !isClean ? "border-warning-border" : ""
      } ${focused ? "ring-primary/50 ring-2" : ""} ${selected ? "bg-muted/20" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {!compact && onToggleSelect && (
            <input
              type="checkbox"
              aria-label={`Select ${rec.itemTitle}`}
              checked={selected}
              onChange={() => onToggleSelect(id)}
              className="mt-1.5 h-4 w-4 rounded"
            />
          )}
          {!compact && <ItemPhoto src={rec.thumbnailUrl} width={48} height={48} className="rounded border" />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={rec.priority === "High" ? "destructive" : rec.priority === "Medium" ? "warning" : "secondary"}>
                {rec.action}
              </Badge>
              <Badge variant="outline">{CATEGORY_LABELS[rec.category ?? ""] ?? rec.category}</Badge>
              <Badge variant="secondary">{rec.accountName} ({rec.channel})</Badge>
              {rec.source && rec.source !== "Evaluator" && <Badge variant="info">{rec.source}</Badge>}
              {isClean ? (
                <Badge variant="success" className="gap-1">
                  <ShieldCheck className="h-3 w-3" /> Vetted · {rec.confidenceScore}%
                </Badge>
              ) : (
                <Badge variant="warning" className="gap-1">
                  <AlertTriangle className="h-3 w-3" /> Guardrail warning · {rec.confidenceScore}%
                </Badge>
              )}
              {!compact && (
                <Badge variant={AGE_TONES[rec.ageBucket ?? "Fresh"] ?? "secondary"}>
                  {rec.daysListed}d · {rec.ageBucket}
                </Badge>
              )}
            </div>
            {!compact && (
              <Link href={`/inventory/${rec.inventoryItemId}?tab=channels`} className="mt-1 block truncate font-medium hover:underline">
                {rec.itemTitle}
              </Link>
            )}
            <p className="text-muted-foreground mt-1 text-sm">{rec.rationale}</p>
          </div>
        </div>
      </div>

      {/* Live / Server Guardrail Warnings */}
      {warnings.length > 0 && (
        <div className="border-warning-border bg-warning-surface text-warning mt-3 rounded-md border px-3 py-2 text-xs">
          <p className="font-semibold">Guardrail Checks</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Before -> After Diff & Live Profit Math */}
      <div className="bg-muted/30 mt-3 grid gap-3 rounded-lg border p-3 text-xs sm:grid-cols-2">
        {(rec.currentPrice != null || shownPrice != null) && (
          <div>
            <p className="text-muted-foreground text-[10px] font-semibold uppercase tracking-wide">
              Price &amp; Net Profit {priceEdited ? "(live)" : ""}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-semibold tabular-nums">
                {rec.currentPrice != null ? formatCurrency(rec.currentPrice) : "Not listed"}
                {shownPrice != null ? ` → ${formatCurrency(shownPrice)}` : ""}
              </span>
              {deltaText && (
                <span className={`text-xs font-medium tabular-nums ${shownPrice != null && rec.currentPrice != null && shownPrice < rec.currentPrice ? "text-warning" : "text-success"}`}>
                  {deltaText}
                </span>
              )}
            </div>
            <p className="text-muted-foreground mt-0.5 tabular-nums">
              {shownNet != null ? `Net: ${formatCurrency(shownNet)}` : ""}
              {shownProfit != null ? (
                <span className={shownProfit < 0 ? "text-destructive font-semibold" : "text-success font-medium"}>
                  {` · Profit: ${formatCurrency(shownProfit)}`}
                  {shownMargin != null ? ` (${shownMargin}%)` : ""}
                </span>
              ) : null}
              {rec.purchasePrice != null ? ` · Cost: ${formatCurrency(rec.purchasePrice)}` : ""}
              {(rec.soldCompCount ?? 0) > 0 ? ` · ${rec.soldCompCount} comps med ${formatCurrency(rec.soldCompMedian ?? 0)}` : ""}
            </p>
          </div>
        )}

        {(rec.suggestedTitle || effectiveTitle) && (
          <div>
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide">
              <span className="text-muted-foreground">Title diff</span>
              <span className={titleOver ? "text-destructive" : "text-muted-foreground"}>
                {(effectiveTitle || rec.suggestedTitle || "").length}/{titleMax} chars
              </span>
            </div>
            {rec.currentTitle && <p className="text-muted-foreground mt-1 line-through">{rec.currentTitle}</p>}
            <p className="mt-0.5 font-medium text-foreground">{effectiveTitle || rec.suggestedTitle}</p>
            <div className="bg-muted mt-1.5 h-1 w-full overflow-hidden rounded-full">
              <div className={`h-full transition-all ${titleOver ? "bg-destructive" : "bg-primary"}`} style={{ width: `${titleFillPct}%` }} />
            </div>
          </div>
        )}

        {(rec.suggestedDescription || description.trim()) && (
          <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
            {rec.currentDescription && (
              <div className="rounded border bg-background/60 p-2">
                <p className="text-muted-foreground text-[10px] font-semibold uppercase">Before</p>
                <p className="text-muted-foreground mt-1 line-clamp-4 whitespace-pre-line">{rec.currentDescription}</p>
              </div>
            )}
            <div className={`rounded border bg-background p-2 ${rec.currentDescription ? "" : "sm:col-span-2"}`}>
              <p className="text-success text-[10px] font-semibold uppercase">After</p>
              <p className="mt-1 line-clamp-4 whitespace-pre-line text-foreground">{description.trim() || rec.suggestedDescription}</p>
            </div>
          </div>
        )}
      </div>

      {/* Evidence pills */}
      {evidence.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {evidence.map((fact, idx) => (
            <span key={idx} className="bg-muted text-muted-foreground rounded-md px-2 py-0.5 text-[11px]">
              {fact}
            </span>
          ))}
        </div>
      )}

      {/* Inline quick-edit */}
      {editing && rec.action !== "Delist" && (
        <div className="bg-muted/20 mt-3 space-y-2 rounded-lg border p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">Price ($)</span>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                aria-invalid={priceInvalid}
                className="h-8"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className={titleOver ? "text-destructive font-medium" : "text-muted-foreground"}>
                Title ({effectiveTitle.length}/{titleMax} chars)
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Leave blank to keep current title"
                aria-invalid={titleOver}
                className="h-8"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="text-muted-foreground">Description</span>
            <Textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Leave blank to keep current description"
              className="text-xs"
            />
          </label>
        </div>
      )}

      {/* Action bar */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            value={mode}
            onChange={(e) => setMode(e.target.value as "" | ExecutionMode)}
            aria-label="Execution mode"
            className="h-8 w-auto text-xs"
          >
            <option value="">Default ({rec.defaultExecutionMode})</option>
            <option value="Assisted">Assisted</option>
            <option value="Auto">Auto (paced)</option>
          </NativeSelect>
          <Button type="button" size="sm" disabled={pending || priceInvalid || titleOver} onClick={handleApprove}>
            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
            {effectiveMode === "Auto" ? "Approve & Queue Auto" : ready ? "Approve & Open" : "Approve"}
          </Button>
          {rec.action !== "Delist" && (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setEditing((v) => !v)}>
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              {editing ? "Close edit" : "Edit first"}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={handleSnooze}>
            <Clock className="mr-1 h-3.5 w-3.5" /> Snooze 14d
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={handleDismiss}>
            <X className="mr-1 h-3.5 w-3.5" /> Dismiss
          </Button>
        </div>
      </div>

      {outcome && !outcome.ok && (
        <div className="mt-2">
          <Notice tone="destructive">{outcome.message}</Notice>
        </div>
      )}
    </Card>
  );
}
