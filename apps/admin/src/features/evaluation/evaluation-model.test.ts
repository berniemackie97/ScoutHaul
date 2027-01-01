import { describe, expect, it } from "vitest";
import { computeLiveEconomics, filterAndSortRecommendations, formatPriceDelta, parseProposalsJson, type Recommendation } from "./evaluation-model";

describe("evaluation live economics & guardrails", () => {
  it("computes net proceeds, profit, margin, and triggers floor & drop guardrails live", () => {
    const clean = computeLiveEconomics({ price: 50, currentPrice: 60, purchasePrice: 15, feePercent: 14 });
    expect(clean.netProceeds).toBe(43);
    expect(clean.profit).toBe(28);
    expect(clean.marginPercent).toBe(56);
    expect(clean.dropPercent).toBe(16.7);
    expect(clean.warnings).toEqual([]);

    const risky = computeLiveEconomics({ price: 20, currentPrice: 60, purchasePrice: 22, feePercent: 14 });
    expect(risky.profit).toBeLessThan(0);
    expect(risky.warnings.some((w) => w.includes("single-step guardrail"))).toBe(true);
    expect(risky.warnings.some((w) => w.includes("net loss"))).toBe(true);
  });

  it("formats signed price deltas cleanly", () => {
    expect(formatPriceDelta(60, 51)).toBe("-$9 (-15%)");
    expect(formatPriceDelta(50, 54)).toBe("+$4 (+8%)");
    expect(formatPriceDelta(50, 50)).toBeNull();
  });
});

describe("external agent proposal JSON parser", () => {
  it("strips markdown fences and normalizes proposals", () => {
    const raw = '```json\n{"sourceAgent":"Claude","proposals":[{"inventoryItemId":"111","channel":"eBay","action":"Update","price":39,"title":"Clean Title"}]}\n```';
    const parsed = parseProposalsJson(raw);
    expect("error" in parsed).toBe(false);
    if (!("error" in parsed)) {
      expect(parsed.sourceAgent).toBe("Claude");
      expect(parsed.proposals).toHaveLength(1);
      expect(parsed.proposals[0]?.price).toBe(39);
    }
  });

  it("rejects empty or invalid JSON cleanly", () => {
    expect("error" in parseProposalsJson("{}")).toBe(true);
    expect("error" in parseProposalsJson("not json")).toBe(true);
  });
});

describe("recommendation filtering, optimistic hiding, and sorting", () => {
  const recs: Recommendation[] = [
    { id: "1", itemTitle: "Patagonia Fleece", channel: "eBay", category: "Pricing", priority: "Medium", confidenceScore: 80, vettingPassed: true, daysListed: 45, estimatedProfit: 22, source: "Evaluator" },
    { id: "2", itemTitle: "Carhartt Jacket", channel: "Facebook Marketplace", category: "CrossPost", priority: "High", confidenceScore: 92, vettingPassed: true, daysListed: 75, estimatedProfit: 40, source: "Claude" },
    { id: "3", itemTitle: "Nike Shorts", channel: "Depop", category: "CopyRefresh", priority: "Low", confidenceScore: 55, vettingPassed: false, daysListed: 95, estimatedProfit: 8, source: "Evaluator" },
  ];

  it("filters by platform, agent source, vetting, search, and optimistic hidden ids", () => {
    expect(filterAndSortRecommendations(recs, { query: "", channel: "Facebook Marketplace", category: "All", vetting: "all", sort: "priority" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterAndSortRecommendations(recs, { query: "", channel: "All", category: "Agents", vetting: "all", sort: "priority" }).map((r) => r.id)).toEqual(["2"]);
    expect(filterAndSortRecommendations(recs, { query: "", channel: "All", category: "All", vetting: "warn", sort: "priority" }).map((r) => r.id)).toEqual(["3"]);
    expect(filterAndSortRecommendations(recs, { query: "fleece", channel: "All", category: "All", vetting: "all", sort: "priority" }).map((r) => r.id)).toEqual(["1"]);
    expect(filterAndSortRecommendations(recs, { query: "", channel: "All", category: "All", vetting: "all", sort: "oldest", hiddenIds: new Set(["3"]) }).map((r) => r.id)).toEqual(["2", "1"]);
  });
});
