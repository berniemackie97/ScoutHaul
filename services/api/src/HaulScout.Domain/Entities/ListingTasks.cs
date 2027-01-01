using HaulScout.Domain.Common;

namespace HaulScout.Domain.Entities;

public enum ListingTaskAction
{
    Post,
    Update,
    Delist,
}

/// <summary>Whether the extension prefills for a person to submit, or executes the submit/delist step itself with human-like pacing.</summary>
public enum ListingExecutionMode
{
    /// <summary>Opens the form, fills values, highlights the marketplace button, and waits for a person to submit.</summary>
    Assisted,

    /// <summary>Prefills and clicks submit/save/delist with human-like pacing and governor caps; falls back to Assisted if anything is missing or blocked.</summary>
    Auto,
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
/// marketplace's own form, and either wait for the person (Assisted) or submit with human-like pacing (Auto).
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

    /// <summary>Whether the extension assists a person or submits automatically for this task.</summary>
    public ListingExecutionMode ExecutionMode { get; set; } = ListingExecutionMode.Assisted;

    /// <summary>The price to list or update to on this channel. Null when unchanged or for a delist.</summary>
    public decimal? Price { get; set; }

    /// <summary>Optional title override for Post or Update. Null leaves the title unchanged on Update (or uses the item title on Post).</summary>
    public string? Title { get; set; }

    /// <summary>Optional description override for Post or Update. Null leaves the description unchanged on Update (or uses the item description on Post).</summary>
    public string? Description { get; set; }

    /// <summary>Why this change was proposed (e.g. from inventory aging evaluation or an external agent).</summary>
    public string? Rationale { get; set; }

    /// <summary>Where this task originated: Operator, Evaluation, or an external agent name.</summary>
    public string? Source { get; set; }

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
