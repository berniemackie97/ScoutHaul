using HaulScout.Domain.Common;

namespace HaulScout.Domain.Entities;

public enum RecommendationStatus
{
    PendingReview,
    Approved,
    Dismissed,
    Snoozed,
    Superseded,
}

public enum RecommendationCategory
{
    Pricing,
    CopyRefresh,
    CrossPost,
    Delist,
    QualityFix,
}

/// <summary>
/// Per-organization rules and safety guardrails for inventory evaluation, repricing cooldowns, margin floors,
/// and optional auto-approval of low-risk vetted changes. Zero AI API cost — governs both the built-in
/// deterministic evaluator and external subscription-backed agents (Claude, Gemini, ChatGPT, Grok).
/// </summary>
public sealed class InventoryEvaluationPolicy : EntityBase, IOrganizationScoped
{
    public Guid OrganizationId { get; set; }

    public int AgingDays { get; set; } = 30;
    public int StaleDays { get; set; } = 60;
    public int AgedDays { get; set; } = 90;

    public decimal AgingMarkdownPercent { get; set; } = 10m;
    public decimal StaleMarkdownPercent { get; set; } = 15m;
    public decimal AgedMarkdownPercent { get; set; } = 25m;

    /// <summary>Minimum days after a price update before another markdown may be suggested.</summary>
    public int RepriceCooldownDays { get; set; } = 14;

    /// <summary>Minimum net profit margin % guardrail when purchase cost is known.</summary>
    public decimal MinProfitMarginPercent { get; set; } = 15m;

    /// <summary>Minimum net profit dollar floor when purchase cost is known.</summary>
    public decimal MinNetProfitDollars { get; set; } = 3m;

    /// <summary>Maximum single-step price reduction % before flagging a guardrail warning.</summary>
    public decimal MaxSingleDropPercent { get; set; } = 35m;

    /// <summary>Opt-in: automatically approve vetted-clean markdowns on refresh without manual review.</summary>
    public bool AutoApproveSafeMarkdowns { get; set; }

    /// <summary>Opt-in: automatically approve delists for items already marked sold elsewhere.</summary>
    public bool AutoApproveDelistsOnSold { get; set; }

    public static InventoryEvaluationPolicy CreateDefault(Guid organizationId) => new() { OrganizationId = organizationId };
}

/// <summary>
/// A persistent, server-vetted merchandising recommendation staged for operator review before execution.
/// Produced either by HaulScout's deterministic evaluator or by an external agent (Claude, Gemini, ChatGPT, Grok).
/// </summary>
public sealed class InventoryRecommendation : EntityBase, IOrganizationScoped
{
    public Guid OrganizationId { get; set; }
    public Guid InventoryItemId { get; set; }
    public InventoryItem? InventoryItem { get; set; }
    public Guid ChannelAccountId { get; set; }
    public ChannelAccount? ChannelAccount { get; set; }

    public ListingTaskAction Action { get; set; }
    public RecommendationStatus Status { get; set; } = RecommendationStatus.PendingReview;
    public RecommendationCategory Category { get; set; } = RecommendationCategory.Pricing;

    public required string Priority { get; set; } = "Medium";
    public int ConfidenceScore { get; set; }
    public bool VettingPassed { get; set; }

    public decimal? CurrentPrice { get; set; }
    public decimal? SuggestedPrice { get; set; }

    public string? CurrentTitle { get; set; }
    public string? SuggestedTitle { get; set; }

    public string? CurrentDescription { get; set; }
    public string? SuggestedDescription { get; set; }

    public decimal? EstimatedNetProceeds { get; set; }
    public decimal? EstimatedProfit { get; set; }
    public decimal? EstimatedMarginPercent { get; set; }

    public required string RuleCode { get; set; } = "agent_proposal";
    public required string Source { get; set; } = "Evaluator";
    public required string Rationale { get; set; } = string.Empty;

    /// <summary>JSON array of concrete evidence facts (comps, CTR/impressions, velocity, fee math).</summary>
    public string EvidenceJson { get; set; } = "[]";

    /// <summary>JSON array of server-vetted guardrail warnings.</summary>
    public string GuardrailWarningsJson { get; set; } = "[]";

    public DateTimeOffset? SnoozedUntil { get; set; }
    public DateTimeOffset? ReviewedAt { get; set; }
    public Guid? ReviewedByUserId { get; set; }
    public string? DismissReason { get; set; }

    /// <summary>The listing task created when this recommendation was approved.</summary>
    public Guid? ListingTaskId { get; set; }
}
