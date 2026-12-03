using HaulScout.Domain.Common;

namespace HaulScout.Domain.Entities;

public enum ListingTaskAction
{
    Post,
    Update,
    Delist,
}

public enum ListingTaskStatus
{
    /// <summary>Approved in the portal; waiting for a browser to open it.</summary>
    Approved,

    /// <summary>Open in a browser, filled in, waiting for the person to submit it on the marketplace.</summary>
    Open,

    Done,
    Cancelled,
}

/// <summary>
/// One approved change to one item's presence on one account. Approval lets the extension open and fill the
/// marketplace's own form; a person presses the marketplace's button and then confirms what happened.
/// </summary>
public sealed class ListingTask : EntityBase, IOrganizationScoped
{
    public static readonly TimeSpan HeldFor = TimeSpan.FromHours(2);

    public Guid OrganizationId { get; set; }
    public Guid InventoryItemId { get; set; }
    public InventoryItem? InventoryItem { get; set; }
    public Guid ChannelAccountId { get; set; }
    public ChannelAccount? ChannelAccount { get; set; }

    public ListingTaskAction Action { get; set; }
    public ListingTaskStatus Status { get; set; } = ListingTaskStatus.Approved;

    /// <summary>The price to list at on this channel. Null for a delist.</summary>
    public decimal? Price { get; set; }

    public Guid ApprovedByUserId { get; set; }
    public DateTimeOffset ApprovedAt { get; set; }

    public Guid? SyncAgentId { get; set; }
    public DateTimeOffset? OpenedAt { get; set; }
    public DateTimeOffset? FinishedAt { get; set; }

    /// <summary>Why it came back or was cancelled, in the operator's words.</summary>
    public string? Message { get; set; }

    /// <summary>Changes on every write, so two browsers cannot both open it.</summary>
    public Guid Version { get; set; } = Guid.NewGuid();

    public bool IsPending => Status is ListingTaskStatus.Approved or ListingTaskStatus.Open;

    public bool IsHeldBy(Guid agentId) => Status == ListingTaskStatus.Open && SyncAgentId == agentId;

    /// <summary>A browser closed mid-task lets go after a while, so another can pick it up.</summary>
    public bool IsHeldByAnother(Guid agentId, DateTimeOffset now) =>
        Status == ListingTaskStatus.Open && SyncAgentId != agentId && OpenedAt + HeldFor > now;

    public void Open(Guid agentId, DateTimeOffset now)
    {
        Status = ListingTaskStatus.Open;
        SyncAgentId = agentId;
        OpenedAt = now;
        Message = null;
        Version = Guid.NewGuid();
    }

    public void Release(string? message)
    {
        Status = ListingTaskStatus.Approved;
        SyncAgentId = null;
        OpenedAt = null;
        Message = message;
        Version = Guid.NewGuid();
    }

    public void Finish(ListingTaskStatus status, string? message, DateTimeOffset now)
    {
        Status = status;
        Message = message;
        FinishedAt = now;
        Version = Guid.NewGuid();
    }
}
