import type { components } from "@overhaul/api-client";

export type Recommendation = components["schemas"]["InventoryRecommendationDto"];
export type EvaluationPolicy = components["schemas"]["InventoryEvaluationPolicyDto"];
export type ProposalInput = components["schemas"]["AgentProposalInput"];

export type SortMode = "priority" | "oldest" | "confidence" | "profit" | "markdown";

export interface LiveEconomics {
  netProceeds: number | null;
  profit: number | null;
  marginPercent: number | null;
  dropPercent: number | null;
  deltaDollars: number | null;
  warnings: string[];
}

export function computeLiveEconomics(params: {
  price: number | null;
  currentPrice?: number | null;
  purchasePrice?: number | null;
  feePercent: number;
  policy?: EvaluationPolicy | null;
}): LiveEconomics {
  const { price, currentPrice, purchasePrice, feePercent, policy } = params;
  if (price === null || !Number.isFinite(price) || price <= 0) {
    return { netProceeds: null, profit: null, marginPercent: null, dropPercent: null, deltaDollars: null, warnings: [] };
  }

  const netProceeds = Math.round(price * (1 - feePercent / 100) * 100) / 100;
  const profit = purchasePrice != null ? Math.round((netProceeds - purchasePrice) * 100) / 100 : null;
  const marginPercent = profit !== null && price > 0 ? Math.round((profit / price) * 1000) / 10 : null;
  const deltaDollars = currentPrice != null ? Math.round((price - currentPrice) * 100) / 100 : null;
  const dropPercent =
    currentPrice != null && currentPrice > 0 && price < currentPrice
      ? Math.round(((currentPrice - price) / currentPrice) * 1000) / 10
      : null;

  const warnings: string[] = [];
  const maxDrop = policy?.maxSingleDropPercent ?? 35;
  const minMargin = policy?.minProfitMarginPercent ?? 15;
  const minProfit = policy?.minNetProfitDollars ?? 3;

  if (dropPercent !== null && dropPercent > maxDrop) {
    warnings.push(`Drop of ${dropPercent}% exceeds your ${maxDrop}% single-step guardrail.`);
  }
  if (profit !== null) {
    if (profit < 0) {
      warnings.push(`Projected net loss of $${Math.abs(profit).toFixed(2)} after ~${feePercent}% fees.`);
    } else if (profit < minProfit || (marginPercent !== null && marginPercent < minMargin)) {
      warnings.push(`Below profit floor ($${minProfit} / ${minMargin}%).`);
    }
  }

  return { netProceeds, profit, marginPercent, dropPercent, deltaDollars, warnings };
}

export function formatPriceDelta(current: number | null | undefined, suggested: number | null | undefined): string | null {
  if (current == null || suggested == null || current <= 0) return null;
  const diff = suggested - current;
  if (Math.abs(diff) < 0.01) return null;
  const pct = Math.round((diff / current) * 100);
  const sign = diff > 0 ? "+" : "-";
  return `${sign}$${Math.abs(diff).toFixed(2).replace(/\.00$/, "")} (${diff > 0 ? "+" : ""}${pct}%)`;
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

export function parseProposalsJson(raw: string): { sourceAgent: string; proposals: ProposalInput[] } | { error: string } {
  try {
    const parsed = JSON.parse(stripCodeFences(raw)) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { proposals?: unknown }).proposals)
        ? (parsed as { proposals: unknown[] }).proposals
        : null;
    if (!list || list.length === 0) {
      return { error: 'Expected a JSON array or {"proposals": [...]} with at least one item.' };
    }

    const sourceAgent =
      parsed && typeof parsed === "object" && typeof (parsed as { sourceAgent?: unknown }).sourceAgent === "string"
        ? (parsed as { sourceAgent: string }).sourceAgent
        : "External Agent";

    const proposals: ProposalInput[] = list.map((entry) => {
      const row = entry as Record<string, unknown>;
      return {
        inventoryItemId: String(row.inventoryItemId ?? ""),
        channelAccountId: typeof row.channelAccountId === "string" ? row.channelAccountId : null,
        channel: typeof row.channel === "string" ? row.channel : null,
        action: (row.action as ProposalInput["action"]) ?? "Update",
        price: typeof row.price === "number" ? row.price : null,
        title: typeof row.title === "string" ? row.title : null,
        description: typeof row.description === "string" ? row.description : null,
        rationale: typeof row.rationale === "string" ? row.rationale : null,
        executionMode: (row.executionMode as ProposalInput["executionMode"]) || undefined,
        allowPossibleDuplicate: Boolean(row.allowPossibleDuplicate),
        evidence: Array.isArray(row.evidence) ? row.evidence.map(String) : undefined,
      };
    });

    return { sourceAgent, proposals };
  } catch (error) {
    return { error: `Invalid JSON: ${error instanceof Error ? error.message : "could not parse"}` };
  }
}

const PRIORITY_RANK: Record<string, number> = { High: 3, Medium: 2, Low: 1 };

export function filterAndSortRecommendations(
  recs: readonly Recommendation[],
  filters: {
    query: string;
    channel: string;
    category: string;
    vetting: "all" | "clean" | "warn";
    sort: SortMode;
    hiddenIds?: ReadonlySet<string>;
  },
): Recommendation[] {
  const q = filters.query.trim().toLowerCase();
  const filtered = recs.filter((rec) => {
    if (rec.id && filters.hiddenIds?.has(rec.id)) return false;
    if (filters.channel !== "All" && rec.channel !== filters.channel) return false;
    if (filters.category === "Agents" && rec.source === "Evaluator") return false;
    if (filters.category !== "All" && filters.category !== "Agents") {
      if (filters.category === "Copy") {
        if (rec.category !== "CopyRefresh" && rec.category !== "QualityFix") return false;
      } else if (rec.category !== filters.category) {
        return false;
      }
    }
    if (filters.vetting === "clean" && !rec.vettingPassed) return false;
    if (filters.vetting === "warn" && rec.vettingPassed) return false;
    if (q) {
      const hay = `${rec.itemTitle ?? ""} ${rec.channel ?? ""} ${rec.accountName ?? ""} ${rec.rationale ?? ""} ${rec.source ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sort) {
      case "oldest":
        return (b.daysListed ?? 0) - (a.daysListed ?? 0);
      case "confidence":
        return (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0);
      case "profit":
        return (b.estimatedProfit ?? -9999) - (a.estimatedProfit ?? -9999);
      case "markdown": {
        const dropA = a.currentPrice && a.suggestedPrice ? a.currentPrice - a.suggestedPrice : 0;
        const dropB = b.currentPrice && b.suggestedPrice ? b.currentPrice - b.suggestedPrice : 0;
        return dropB - dropA;
      }
      default: {
        const pDiff = (PRIORITY_RANK[b.priority ?? "Low"] ?? 0) - (PRIORITY_RANK[a.priority ?? "Low"] ?? 0);
        return pDiff !== 0 ? pDiff : (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0);
      }
    }
  });
}
