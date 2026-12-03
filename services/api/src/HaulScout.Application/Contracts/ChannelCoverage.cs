using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Contracts;

// Where each item is and is not listed, and the approved changes a person finishes on the marketplace.

public sealed record CoverageAccountDto(Guid Id, string Channel, string DisplayName, bool CanAssist, int MissingCount);

public sealed record CoverageCellDto(
    Guid ChannelAccountId,
    ChannelCoverageState State,
    decimal? Price,
    string? Url,
    Guid? TaskId,
    ListingTaskAction? TaskAction,
    ListingTaskStatus? TaskStatus);

public sealed record CoverageItemDto(
    Guid Id,
    string Title,
    string? ThumbnailUrl,
    decimal Price,
    // Why it cannot be posted yet; empty means ready.
    IReadOnlyList<string> Blockers,
    IReadOnlyList<CoverageCellDto> Cells);

public sealed record ChannelCoverageDto(
    IReadOnlyList<CoverageAccountDto> Accounts,
    IReadOnlyList<CoverageItemDto> Items,
    int Total,
    int Page,
    int PageSize);

/// <summary>An unmatched listing on the marketplace that may already be this item.</summary>
public sealed record CoverageCandidateDto(Guid PlatformListingId, string Title, decimal Price, string? Url, string? ImageUrl, int Score);

public enum CoverageDecision
{
    /// <summary>It is already listed there; the books just did not know.</summary>
    AlreadyListed,

    /// <summary>It is deliberately not listed there.</summary>
    NotHere,

    /// <summary>Takes back a NotHere.</summary>
    AskAgain,
}

public sealed record CoverageTarget(Guid InventoryItemId, Guid ChannelAccountId);

/// <param name="Url">For one item marked as already listed: the listing's address.</param>
public sealed record DecideCoverageRequest(CoverageDecision Decision, IReadOnlyList<CoverageTarget> Targets, string? Url = null, decimal? Price = null);

/// <param name="AllowPossibleDuplicate">Post even though an unmatched listing there looks like this item.</param>
public sealed record ApproveListingTaskInput(
    Guid InventoryItemId,
    Guid ChannelAccountId,
    ListingTaskAction Action,
    decimal? Price = null,
    bool AllowPossibleDuplicate = false);

public sealed record ApproveListingTasksRequest(IReadOnlyList<ApproveListingTaskInput> Tasks);

public sealed record ListingTaskDto(
    Guid Id,
    Guid InventoryItemId,
    string ItemTitle,
    Guid ChannelAccountId,
    string AccountName,
    string Channel,
    ListingTaskAction Action,
    ListingTaskStatus Status,
    decimal? Price,
    DateTimeOffset ApprovedAt,
    DateTimeOffset? OpenedAt,
    string? Message);

public sealed record CoverageRefusalDto(Guid InventoryItemId, Guid ChannelAccountId, string Reason, bool PossibleDuplicate = false);

public sealed record ApproveListingTasksResultDto(IReadOnlyList<ListingTaskDto> Approved, IReadOnlyList<CoverageRefusalDto> Refused);

public sealed record DecideCoverageResultDto(int Changed, IReadOnlyList<CoverageRefusalDto> Refused);

// ── Agent ──────────────────────────────────────────────────────────────────────────────────────

/// <param name="SignedInAs">Who the browser is signed in as there, when it can tell.</param>
public sealed record OpenListingTaskRequest(string? SignedInAs = null);

/// <summary>What a person would otherwise type into the marketplace's form.</summary>
public sealed record ListingDraftDto(
    string Title,
    string? Description,
    decimal? Price,
    string? Brand,
    string? Category,
    string? Condition,
    string? Size,
    IReadOnlyList<string> Colors,
    IReadOnlyList<Guid> PhotoIds);

public sealed record AgentListingTaskDto(ListingTaskDto Task, string? ExternalListingId, string? ListingUrl, ListingDraftDto Draft);

/// <param name="ListingUrl">The listing the person was on when they confirmed, when there was one.</param>
public sealed record CompleteListingTaskRequest(string? ListingUrl = null);

public sealed record ReleaseListingTaskRequest(string? Message = null);
