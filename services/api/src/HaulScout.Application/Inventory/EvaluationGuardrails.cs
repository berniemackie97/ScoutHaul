using HaulScout.Application.Channels;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Services;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

public sealed record VettingResult(
    bool Passed,
    int Confidence,
    decimal? EstimatedNetProceeds,
    decimal? EstimatedProfit,
    decimal? EstimatedMarginPercent,
    IReadOnlyList<string> Evidence,
    IReadOnlyList<string> Warnings);

/// <summary>
/// Pure financial math, platform limits, copy helpers, and server-side safety guardrails shared by both
/// HaulScout's deterministic evaluator and external agent proposals (Claude, Gemini, ChatGPT, Grok).
/// </summary>
public static class EvaluationGuardrails
{
    private static readonly Dictionary<string, int> PlatformTitleLimits = new(StringComparer.OrdinalIgnoreCase)
    {
        ["eBay"] = 80,
        ["Poshmark"] = 80,
        ["Mercari"] = 80,
        ["Facebook Marketplace"] = 99,
        ["Vinted"] = 100,
        ["Depop"] = 150,
    };

    public static int TitleLimitFor(string? channel) =>
        channel is not null && PlatformTitleLimits.TryGetValue(channel.Trim(), out int limit) ? limit : 100;

    public static DateTimeOffset EarliestListedAt(InventoryItem item)
    {
        DateTimeOffset? earliestListing = item.ChannelListings
            .Where(listing => ChannelPresence.IsLive(listing.Status) && listing.ListedAt is not null)
            .Select(listing => listing.ListedAt)
            .OrderBy(at => at)
            .FirstOrDefault();
        return earliestListing ?? item.ListedAt ?? item.CreatedAt;
    }

    public static InventoryAgeBucket BucketOf(int days, InventoryEvaluationPolicy? policy = null)
    {
        int aging = policy?.AgingDays ?? 30;
        int stale = policy?.StaleDays ?? 60;
        int aged = policy?.AgedDays ?? 90;
        return days >= aged ? InventoryAgeBucket.Aged
            : days >= stale ? InventoryAgeBucket.Stale
            : days >= aging ? InventoryAgeBucket.Aging
            : InventoryAgeBucket.Fresh;
    }

    public static decimal EstimateFeePercent(ChannelAccount account)
    {
        ChannelFeeProfileDto? profile = SalesChannelCatalog.FindProfile(account.Channel, account.DefaultFeeProfileId);
        if (profile is null)
        {
            return 0m;
        }

        decimal total = 0m;
        foreach (ChannelFeeRuleDto rule in profile.PlatformRules.Concat(profile.PaymentRules))
        {
            if (rule.Percent is decimal pct && rule.AppliesAboveAmount is null or 0m)
            {
                total += pct;
            }
        }

        return total;
    }

    public static decimal NetProceeds(decimal price, decimal feePercent) =>
        Math.Round(price * (1m - feePercent / 100m), 2, MidpointRounding.AwayFromZero);

    public static decimal FloorPrice(InventoryItem item, decimal feePercent, InventoryEvaluationPolicy policy)
    {
        if (item.PurchasePrice is not decimal cost || cost <= 0m)
        {
            return Math.Max(5m, policy.MinNetProfitDollars + 2m);
        }

        decimal keepFraction = Math.Max(0.25m, 1m - feePercent / 100m);
        decimal dollarFloor = (cost + policy.MinNetProfitDollars) / keepFraction;
        decimal marginKeep = Math.Max(0.15m, keepFraction - policy.MinProfitMarginPercent / 100m);
        decimal marginFloor = cost / marginKeep;
        return Math.Ceiling(Math.Max(dollarFloor, marginFloor));
    }

    public static decimal RoundForChannel(string channel, decimal price) =>
        channel.Equals("Poshmark", StringComparison.OrdinalIgnoreCase) || channel.Equals("Facebook Marketplace", StringComparison.OrdinalIgnoreCase)
            ? Math.Max(1m, Math.Round(price, 0, MidpointRounding.AwayFromZero))
            : Math.Max(1m, Math.Round(price, 2, MidpointRounding.AwayFromZero));

    public static decimal SuggestedChannelPrice(decimal shelfPrice, decimal feePercent) =>
        feePercent >= 18m
            ? Math.Round(shelfPrice * 1.08m, 0, MidpointRounding.AwayFromZero)
            : Math.Round(shelfPrice, 2, MidpointRounding.AwayFromZero);

    public static bool IsSoldObservation(MarketObservation obs) =>
        obs.ObservationType is MarketObservationType.Sold or MarketObservationType.ManualSold or MarketObservationType.InternalSale;

    public static (decimal? Median, int Count) SoldCompStats(InventoryItem item, MarketAnalysis? analysis)
    {
        List<decimal> soldPrices = item.MarketObservations
            .Where(o => !o.IsArchived && IsSoldObservation(o) && o.TotalPrice > 0m)
            .Select(o => o.TotalPrice)
            .OrderBy(p => p)
            .ToList();

        if (soldPrices.Count > 0)
        {
            int mid = soldPrices.Count / 2;
            decimal median = soldPrices.Count % 2 == 1
                ? soldPrices[mid]
                : Math.Round((soldPrices[mid - 1] + soldPrices[mid]) / 2m, 2);
            return (median, soldPrices.Count);
        }

        if (analysis is { EstimatedSalePrice: > 0m, SoldCompCount: > 0 })
        {
            return (analysis.EstimatedSalePrice, analysis.SoldCompCount);
        }

        return (null, 0);
    }

    public static string BuildImprovedTitle(InventoryItem item, string channel)
    {
        int limit = TitleLimitFor(channel);
        List<string> parts = [];
        string baseTitle = item.Title.Trim();
        parts.Add(baseTitle);
        if (!string.IsNullOrWhiteSpace(item.Brand) && !baseTitle.Contains(item.Brand, StringComparison.OrdinalIgnoreCase))
            parts.Insert(0, item.Brand.Trim());
        if (!string.IsNullOrWhiteSpace(item.SizeValue) && !baseTitle.Contains(item.SizeValue, StringComparison.OrdinalIgnoreCase))
            parts.Add($"Size {item.SizeValue.Trim()}");
        if (item.Colors.Count > 0 && !baseTitle.Contains(item.Colors[0], StringComparison.OrdinalIgnoreCase))
            parts.Add(item.Colors[0]);
        if (!string.IsNullOrWhiteSpace(item.Condition) && !baseTitle.Contains(item.Condition, StringComparison.OrdinalIgnoreCase))
            parts.Add(item.Condition.Trim());

        string joined = string.Join(" ", parts.Where(p => !string.IsNullOrWhiteSpace(p)));
        return joined.Length <= limit ? joined : joined[..limit].TrimEnd();
    }

    public static string BuildImprovedDescription(InventoryItem item)
    {
        if (!string.IsNullOrWhiteSpace(item.Description) && item.Description.Trim().Length >= 80)
        {
            return item.Description.Trim();
        }

        List<string> lines = [item.Title.Trim()];
        if (!string.IsNullOrWhiteSpace(item.Brand)) lines.Add($"Brand: {item.Brand.Trim()}");
        if (!string.IsNullOrWhiteSpace(item.SizeValue)) lines.Add($"Size: {item.SizeValue.Trim()}");
        if (!string.IsNullOrWhiteSpace(item.Condition)) lines.Add($"Condition: {item.Condition.Trim()}");
        if (item.Colors.Count > 0) lines.Add($"Color: {string.Join(", ", item.Colors)}");
        if (!string.IsNullOrWhiteSpace(item.Description)) lines.Add(item.Description.Trim());
        lines.Add("Ships fast from a clean, smoke-free home. Feel free to message with any questions.");
        return string.Join("\n", lines);
    }

    public static VettingResult VetCandidate(
        InventoryItem item,
        ChannelAccount account,
        ListingTaskAction action,
        decimal? currentPrice,
        decimal? targetPrice,
        string? targetTitle,
        InventoryEvaluationPolicy policy,
        bool inPriceCooldown,
        bool hasCategoryVelocity,
        IEnumerable<string> initialEvidence)
    {
        List<string> evidence = [.. initialEvidence];
        List<string> warnings = [];
        decimal feePct = EstimateFeePercent(account);
        decimal effectivePrice = targetPrice ?? currentPrice ?? StorePublishing.ShelfPrice(item);
        decimal? netProceeds = effectivePrice > 0m ? NetProceeds(effectivePrice, feePct) : null;
        decimal? estProfit = netProceeds.HasValue && item.PurchasePrice is decimal cost
            ? Math.Round(netProceeds.Value - cost, 2, MidpointRounding.AwayFromZero)
            : null;
        decimal? estMargin = estProfit.HasValue && effectivePrice > 0m
            ? Math.Round((estProfit.Value / effectivePrice) * 100m, 1, MidpointRounding.AwayFromZero)
            : null;

        int confidence = 72;
        if (item.MarketObservations.Any(IsSoldObservation)) confidence += 12;
        if (hasCategoryVelocity) confidence += 8;

        if (action == ListingTaskAction.Update && targetPrice is not null && inPriceCooldown)
        {
            warnings.Add($"Price changed within the last {policy.RepriceCooldownDays} days (repricing cooldown).");
            confidence -= 20;
        }

        if (action == ListingTaskAction.Update && currentPrice is decimal cp and > 0m && targetPrice is decimal tp and > 0m && tp < cp)
        {
            decimal dropPct = Math.Round(((cp - tp) / cp) * 100m, 1);
            if (dropPct > policy.MaxSingleDropPercent)
            {
                warnings.Add($"Single-step drop of {dropPct:0.#}% exceeds guardrail ({policy.MaxSingleDropPercent:0.#}%).");
                confidence -= 20;
            }
        }

        if (action != ListingTaskAction.Delist && estProfit is decimal profit)
        {
            if (profit < 0m)
            {
                warnings.Add($"Projected net loss of ${Math.Abs(profit):0.##} after ~{feePct:0.#}% fees and ${item.PurchasePrice:0.##} cost.");
                confidence -= 30;
            }
            else if (profit < policy.MinNetProfitDollars || (estMargin is decimal m && m < policy.MinProfitMarginPercent))
            {
                warnings.Add($"Projected profit (${profit:0.##} / {estMargin:0.#}%) is below your floor (${policy.MinNetProfitDollars:0.##} / {policy.MinProfitMarginPercent:0.#}%).");
                confidence -= 15;
            }
            else
            {
                evidence.Add($"Est. net proceeds ${netProceeds:0.##} → ${profit:0.##} profit ({estMargin:0.#}% margin)");
            }
        }

        int titleLimit = TitleLimitFor(account.Channel);
        if (!string.IsNullOrWhiteSpace(targetTitle) && targetTitle.Trim().Length > titleLimit)
        {
            warnings.Add($"Suggested title ({targetTitle.Trim().Length} chars) exceeds {account.Channel}'s {titleLimit}-char limit.");
            confidence -= 25;
        }

        if (action == ListingTaskAction.Post)
        {
            foreach (string blocker in StorePublishing.ReasonsItCannotBeListed(item))
            {
                warnings.Add(blocker);
                confidence -= 20;
            }
        }

        confidence = Math.Clamp(confidence, 15, 99);
        return new VettingResult(warnings.Count == 0, confidence, netProceeds, estProfit, estMargin, evidence, warnings);
    }

    public static bool ShouldAutoApprove(InventoryEvaluationPolicy policy, InventoryRecommendation rec)
    {
        if (!rec.VettingPassed) return false;
        if (policy.AutoApproveDelistsOnSold && rec.RuleCode == "pending_delist") return true;
        if (policy.AutoApproveSafeMarkdowns && rec.Category == RecommendationCategory.Pricing && rec.ConfidenceScore >= 75) return true;
        return false;
    }
}
