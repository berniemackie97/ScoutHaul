using System.Text;
using System.Text.Json;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

/// <summary>
/// Builds focused, zero-API-cost JSON prompt briefs on demand for external subscription-backed agents
/// (Claude, Gemini, ChatGPT, Grok, or local CLI agents) without inflating every overview response.
/// </summary>
public static class EvaluationPromptBuilder
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false,
    };

    public static readonly IReadOnlyList<(string Id, string Title, string Description)> Catalog =
    [
        ("aged-pricing", "Aged & Comps Pricing Audit", "Reprice stale/aged stock and overpriced items against sold comps while protecting your cost + fee margin floor."),
        ("copy-seo", "Title & Description SEO Rewrite", "Rewrite short, low-CTR, or keyword-thin listings within each platform's character limit to boost click-through."),
        ("cross-post", "Cross-Platform Expansion", "Recommend which missing channels (eBay, Depop, Vinted, Poshmark, Facebook Marketplace) fit each item best based on your sales velocity."),
        ("full-audit", "Full Store Merchandising Audit", "Complete pass covering pricing, copy refreshes, cross-posting, and clearance delists across all evaluated stock."),
    ];

    public static IReadOnlyList<WorkflowPromptDto> MetadataOnly(
        IReadOnlyList<InventoryEvaluationItemDto> items,
        InventoryEvaluationPolicy policy)
    {
        int agedCount = items.Count(i => i.DaysListed >= policy.AgingDays || i.SoldCompMedian is not null);
        int copyCount = items.Count(i => (i.QualitySignals?.Count ?? 0) > 0 || i.Title.Length < 45);
        int gapCount = items.Count(i => i.MissingAccountIds.Count > 0);
        int fullCount = Math.Min(items.Count, 40);

        return
        [
            new(Catalog[0].Id, Catalog[0].Title, Catalog[0].Description, Math.Min(agedCount, 35), string.Empty),
            new(Catalog[1].Id, Catalog[1].Title, Catalog[1].Description, Math.Min(copyCount, 35), string.Empty),
            new(Catalog[2].Id, Catalog[2].Title, Catalog[2].Description, Math.Min(gapCount, 35), string.Empty),
            new(Catalog[3].Id, Catalog[3].Title, Catalog[3].Description, fullCount, string.Empty),
        ];
    }

    public static WorkflowPromptDto BuildForFocus(
        string focus,
        IReadOnlyList<EvaluationAccountSummaryDto> accounts,
        IReadOnlyList<InventoryEvaluationItemDto> items,
        InventoryEvaluationPolicy policy,
        IReadOnlyList<ChannelCategoryVelocity> velocities)
    {
        string normalized = string.IsNullOrWhiteSpace(focus) ? "full-audit" : focus.Trim().ToLowerInvariant();
        (string Id, string Title, string Description) meta = Catalog.FirstOrDefault(c => c.Id == normalized);
        if (meta.Id is null)
        {
            meta = Catalog[3];
        }

        List<InventoryEvaluationItemDto> slice = meta.Id switch
        {
            "aged-pricing" => items.Where(i => i.DaysListed >= policy.AgingDays || i.SoldCompMedian is not null).Take(35).ToList(),
            "copy-seo" => items.Where(i => (i.QualitySignals?.Count ?? 0) > 0 || i.Title.Length < 45).Take(35).ToList(),
            "cross-post" => items.Where(i => i.MissingAccountIds.Count > 0).Take(35).ToList(),
            _ => items.Take(40).ToList(),
        };

        string goal = meta.Id switch
        {
            "aged-pricing" => "Focus strictly on PRICING & DELIST recommendations for aging/overpriced items. Respect cost+fee floors and sold comps.",
            "copy-seo" => "Focus strictly on TITLE & DESCRIPTION rewrites (action: Update) to maximize buyer search visibility and CTR within platform char limits.",
            "cross-post" => "Focus strictly on CROSS-POSTING (action: Post) into missing channels that fit each item's category, fee profile, and historical sales velocity.",
            _ => "Perform a complete merchandising audit: recommend Price updates, Title/Description rewrites, Cross-Posts, and Delists where justified by data.",
        };

        var snapshot = new
        {
            policy = new
            {
                policy.AgingDays,
                policy.StaleDays,
                policy.AgedDays,
                policy.MinProfitMarginPercent,
                policy.MinNetProfitDollars,
                policy.MaxSingleDropPercent,
                policy.RepriceCooldownDays,
            },
            accounts = accounts.Select(a => new { a.Id, a.Channel, a.DisplayName, feePct = a.EstimatedFeePercent, titleMax = a.TitleMaxLength }),
            categoryVelocity = velocities.OrderByDescending(v => v.SoldCount).Take(25),
            items = slice.Select(item => new
            {
                item.Id,
                item.Title,
                description = Text.Fit(item.Description, 220),
                item.Brand,
                item.Category,
                item.Condition,
                item.Size,
                item.DaysListed,
                age = item.AgeBucket.ToString(),
                item.ShelfPrice,
                cost = item.PurchasePrice,
                soldCompMedian = item.SoldCompMedian,
                soldCompCount = item.SoldCompCount,
                qualitySignals = item.QualitySignals,
                liveOn = item.ActiveListings.Select(l => new
                {
                    l.Channel,
                    accountId = l.ChannelAccountId,
                    l.ListedPrice,
                    l.DaysListed,
                    l.DailyImpressions,
                    l.ClickThroughRate,
                    l.LastPriceChangedAt,
                }),
                missingAccountIds = item.MissingAccountIds,
            }),
        };

        StringBuilder sb = new();
        sb.AppendLine($"You are a senior reseller merchandising analyst auditing HaulScout inventory. {goal}");
        sb.AppendLine("Return ONLY valid JSON matching this schema (HaulScout will vet every proposal against cost/fee floors, cooldowns, and platform limits and stage them for review):");
        sb.AppendLine("""{"sourceAgent":"Claude/Gemini/ChatGPT/Grok","proposals":[{"inventoryItemId":"<guid>","channelAccountId":"<guid>","channel":"<eBay|Poshmark|Depop|Vinted|Facebook Marketplace>","action":"Post|Update|Delist","price":29,"title":"Optional rewritten title","description":"Optional rewritten description","rationale":"Concise data-backed reason","evidence":["Fact 1","Fact 2"]}]}""");
        sb.AppendLine($"Guardrails: Respect min margin >= {policy.MinProfitMarginPercent}%, min net profit >= ${policy.MinNetProfitDollars}, max single drop <= {policy.MaxSingleDropPercent}%, eBay/Poshmark titles <= 80 chars, Facebook <= 99 chars, Poshmark/Facebook whole dollars.");
        sb.AppendLine();
        sb.AppendLine("INVENTORY SNAPSHOT:");
        sb.Append(JsonSerializer.Serialize(snapshot, JsonOptions));

        return new WorkflowPromptDto(meta.Id, meta.Title, meta.Description, slice.Count, sb.ToString());
    }
}
