using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Contracts;

/// <summary>How long an active/unsold item has been sitting on the shelf.</summary>
public enum InventoryAgeBucket
{
    /// <summary>Under aging threshold (default 30d).</summary>
    Fresh,

    /// <summary>Aging (default 30–59d).</summary>
    Aging,

    /// <summary>Stale (default 60–89d).</summary>
    Stale,

    /// <summary>Aged (default 90+d).</summary>
    Aged,
}

public sealed record InventoryEvaluationPolicyDto(
    int AgingDays,
    int StaleDays,
    int AgedDays,
    decimal AgingMarkdownPercent,
    decimal StaleMarkdownPercent,
    decimal AgedMarkdownPercent,
    int RepriceCooldownDays,
    decimal MinProfitMarginPercent,
    decimal MinNetProfitDollars,
    decimal MaxSingleDropPercent,
    bool AutoApproveSafeMarkdowns,
    bool AutoApproveDelistsOnSold);

public sealed record UpdateEvaluationPolicyRequest(
    int AgingDays,
    int StaleDays,
    int AgedDays,
    decimal AgingMarkdownPercent,
    decimal StaleMarkdownPercent,
    decimal AgedMarkdownPercent,
    int RepriceCooldownDays,
    decimal MinProfitMarginPercent,
    decimal MinNetProfitDollars,
    decimal MaxSingleDropPercent,
    bool AutoApproveSafeMarkdowns,
    bool AutoApproveDelistsOnSold);

public sealed record EvaluationAccountSummaryDto(
    Guid Id,
    string Channel,
    string DisplayName,
    bool CanAssist,
    ListingExecutionMode PostExecutionMode,
    ListingExecutionMode UpdateExecutionMode,
    ListingExecutionMode DelistExecutionMode,
    decimal EstimatedFeePercent,
    int TitleMaxLength);

public sealed record EvaluationListingDto(
    Guid ChannelAccountId,
    string Channel,
    string AccountName,
    ChannelListingStatus Status,
    decimal? ListedPrice,
    int? DaysListed,
    string? ExternalListingId,
    string? ExternalUrl,
    decimal? EstimatedNetProceeds,
    DateTimeOffset? LastPriceChangedAt = null,
    DateTimeOffset? LastCopyChangedAt = null,
    decimal? DailyImpressions = null,
    decimal? ClickThroughRate = null,
    decimal? SalesConversionRate = null,
    string? QualityAction = null);

public sealed record EvaluationSuggestionDto(
    Guid ChannelAccountId,
    string Channel,
    string AccountName,
    ListingTaskAction Action,
    decimal? CurrentPrice,
    decimal? SuggestedPrice,
    string? SuggestedTitle,
    string? SuggestedDescription,
    string Rationale,
    string Priority,
    string RuleCode,
    RecommendationCategory Category = RecommendationCategory.Pricing,
    int ConfidenceScore = 70,
    bool VettingPassed = true,
    decimal? EstimatedNetProceeds = null,
    decimal? EstimatedProfit = null,
    decimal? EstimatedMarginPercent = null,
    IReadOnlyList<string>? Evidence = null,
    IReadOnlyList<string>? GuardrailWarnings = null);

public sealed record InventoryRecommendationDto(
    Guid Id,
    Guid InventoryItemId,
    string ItemTitle,
    string? ThumbnailUrl,
    int DaysListed,
    InventoryAgeBucket AgeBucket,
    decimal? PurchasePrice,
    decimal? SoldCompMedian,
    int SoldCompCount,
    Guid ChannelAccountId,
    string Channel,
    string AccountName,
    int ChannelTitleMaxLength,
    ListingExecutionMode DefaultExecutionMode,
    ListingTaskAction Action,
    RecommendationStatus Status,
    RecommendationCategory Category,
    string Priority,
    int ConfidenceScore,
    bool VettingPassed,
    decimal? CurrentPrice,
    decimal? SuggestedPrice,
    string? CurrentTitle,
    string? SuggestedTitle,
    string? CurrentDescription,
    string? SuggestedDescription,
    decimal? EstimatedNetProceeds,
    decimal? EstimatedProfit,
    decimal? EstimatedMarginPercent,
    string RuleCode,
    string Source,
    string Rationale,
    IReadOnlyList<string> Evidence,
    IReadOnlyList<string> GuardrailWarnings,
    DateTimeOffset CreatedAt,
    DateTimeOffset? SnoozedUntil,
    Guid? ListingTaskId);

public sealed record InventoryEvaluationItemDto(
    Guid Id,
    string Title,
    string? Description,
    string? Brand,
    string? Category,
    string? Condition,
    string? Size,
    IReadOnlyList<string> Colors,
    string? ThumbnailUrl,
    InventoryStatus Status,
    decimal ShelfPrice,
    decimal? PurchasePrice,
    decimal? EstimatedSalePrice,
    int DaysListed,
    InventoryAgeBucket AgeBucket,
    IReadOnlyList<EvaluationListingDto> ActiveListings,
    IReadOnlyList<Guid> MissingAccountIds,
    IReadOnlyList<EvaluationSuggestionDto> Suggestions,
    int PendingTaskCount,
    decimal? SoldCompMedian = null,
    int SoldCompCount = 0,
    int PhotoCount = 0,
    IReadOnlyList<string>? QualitySignals = null);

public sealed record EvaluationTaskOutcomeDto(
    Guid TaskId,
    Guid InventoryItemId,
    string ItemTitle,
    string Channel,
    string AccountName,
    ListingTaskAction Action,
    ListingTaskStatus Status,
    ListingExecutionMode ExecutionMode,
    decimal? Price,
    bool UpdatedTitle,
    bool UpdatedDescription,
    string? Rationale,
    string? Source,
    DateTimeOffset ApprovedAt,
    DateTimeOffset? FinishedAt,
    string? Message,
    bool SoldSinceTask,
    DateTimeOffset? SoldAt);

public sealed record WorkflowPromptDto(
    string Id,
    string Title,
    string Description,
    int ItemCount,
    string Prompt);

public sealed record InventoryEvaluationSummaryDto(
    int TotalEvaluated,
    int FreshCount,
    int AgingCount,
    int StaleCount,
    int AgedCount,
    int TotalCoverageGaps,
    int SuggestedPriceDrops,
    int SuggestedCrossPosts,
    int SuggestedDelists,
    decimal CapitalTiedUp,
    int PendingReviewCount = 0,
    int VettedCleanCount = 0,
    int WarningCount = 0,
    int CompletedTasksLast30d = 0,
    int SoldAfterTaskLast30d = 0);

public sealed record InventoryEvaluationResponseDto(
    DateTimeOffset GeneratedAt,
    InventoryEvaluationSummaryDto Summary,
    IReadOnlyList<EvaluationAccountSummaryDto> Accounts,
    IReadOnlyList<InventoryEvaluationItemDto> Items,
    string AgentBriefPrompt,
    InventoryEvaluationPolicyDto? Policy = null,
    IReadOnlyList<InventoryRecommendationDto>? Recommendations = null,
    IReadOnlyList<EvaluationTaskOutcomeDto>? RecentTasks = null,
    IReadOnlyList<WorkflowPromptDto>? WorkflowPrompts = null);

public sealed record RefreshEvaluationResultDto(
    int Created,
    int Updated,
    int Superseded,
    int AutoApproved,
    int TotalPendingReview);

/// <summary>
/// One proposed listing change from the deterministic evaluator or an external agent (Claude, Gemini, ChatGPT, Grok).
/// Supply either <see cref="ChannelAccountId"/> or <see cref="Channel"/> (matched against active accounts).
/// </summary>
public sealed record AgentProposalInput(
    Guid InventoryItemId,
    ListingTaskAction Action,
    Guid? ChannelAccountId = null,
    string? Channel = null,
    decimal? Price = null,
    string? Title = null,
    string? Description = null,
    string? Rationale = null,
    ListingExecutionMode? ExecutionMode = null,
    bool AllowPossibleDuplicate = false,
    IReadOnlyList<string>? Evidence = null);

/// <param name="StageForReview">When true, persists vetted proposals into the PendingReview queue instead of approving tasks immediately.</param>
public sealed record ApplyEvaluationProposalsRequest(
    IReadOnlyList<AgentProposalInput> Proposals,
    string? SourceAgent = null,
    bool DryRun = false,
    bool StageForReview = false);

public sealed record EvaluationProposalPreviewDto(
    int Index,
    Guid InventoryItemId,
    string ItemTitle,
    Guid? ChannelAccountId,
    string? AccountName,
    string? Channel,
    ListingTaskAction Action,
    decimal? Price,
    string? Title,
    string? Description,
    ListingExecutionMode ExecutionMode,
    string? Rationale,
    bool Accepted,
    string? Reason,
    bool PossibleDuplicate = false,
    bool VettingPassed = true,
    int ConfidenceScore = 70,
    decimal? EstimatedProfit = null,
    decimal? EstimatedMarginPercent = null,
    IReadOnlyList<string>? GuardrailWarnings = null);

public sealed record ApplyEvaluationProposalsResultDto(
    bool DryRun,
    IReadOnlyList<ListingTaskDto> Approved,
    IReadOnlyList<CoverageRefusalDto> Refused,
    IReadOnlyList<EvaluationProposalPreviewDto> Previews,
    IReadOnlyList<InventoryRecommendationDto>? Staged = null);

public sealed record ApproveRecommendationRequest(
    decimal? Price = null,
    string? Title = null,
    string? Description = null,
    ListingExecutionMode? ExecutionMode = null,
    bool AllowPossibleDuplicate = false);

public sealed record BulkApproveRecommendationsRequest(
    IReadOnlyList<Guid> RecommendationIds,
    bool VettedOnly = true,
    ListingExecutionMode? ExecutionModeOverride = null);

public sealed record BulkApproveRecommendationsResultDto(
    IReadOnlyList<ListingTaskDto> Approved,
    IReadOnlyList<CoverageRefusalDto> Refused);

public sealed record DismissRecommendationRequest(string? Reason = null);

public sealed record SnoozeRecommendationRequest(int Days = 14);

public enum BatchTriageAction
{
    Snooze,
    Dismiss,
}

public sealed record BatchTriageRecommendationsRequest(
    IReadOnlyList<Guid> RecommendationIds,
    BatchTriageAction Action,
    int SnoozeDays = 14,
    string? Reason = null);

public sealed record BatchTriageRecommendationsResultDto(int Updated);
