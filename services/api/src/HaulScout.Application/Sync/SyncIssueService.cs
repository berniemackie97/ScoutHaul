using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Application.Sync.Agents;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Sync;

/// <summary>
/// Sync issues as work: grouped by marketplace and kind, deduplicated per record, and open until a person settles
/// them or a later scan proves them gone.
/// </summary>
public sealed class SyncIssueService(ISyncIssueStore store, SyncHubService hub, ICurrentUserContext currentUser, TimeProvider clock)
{
    private const int OpenLimit = 500;

    public async Task<AppResult<IReadOnlyList<SyncIssueGroupDto>>> ListOpenAsync(CancellationToken cancellationToken)
    {
        IReadOnlyList<SyncIssueRow> rows = await store.ListOpenAsync(currentUser.OrganizationId, OpenLimit, cancellationToken);
        SyncIssueGroupDto[] groups =
        [
            .. rows
                .GroupBy(row => (Platform: row.Platform, Code: EffectiveCode(row.Issue)))
                .Select(group =>
                {
                    (string title, string? fix) = SyncIssueCodes.Describe(group.Key.Code);
                    SyncIssueSeverity severity = group.Any(row => row.Issue.Severity == SyncIssueSeverity.Error) ? SyncIssueSeverity.Error : SyncIssueSeverity.Warning;
                    SyncIssueDto[] collapsed =
                    [
                        .. group
                            .GroupBy(row => CollapseKey(row, group.Key.Code), StringComparer.OrdinalIgnoreCase)
                            .Select(Collapse)
                            .OrderByDescending(issue => issue.CreatedAt),
                    ];
                    return new SyncIssueGroupDto(
                        group.Key.Platform,
                        group.Key.Code,
                        title,
                        fix,
                        severity,
                        collapsed.Length,
                        collapsed.Max(issue => issue.CreatedAt),
                        collapsed);
                })
                .OrderByDescending(group => group.Severity)
                .ThenByDescending(group => group.LatestAt),
        ];
        return AppResult<IReadOnlyList<SyncIssueGroupDto>>.Ok(groups);
    }

    public async Task<AppResult<SyncIssueSnapshotDto>> GetSnapshotAsync(Guid issueId, CancellationToken cancellationToken)
    {
        SyncRunIssue? issue = await store.FindAsync(currentUser.OrganizationId, issueId, cancellationToken);
        return issue is null
            ? AppResult<SyncIssueSnapshotDto>.NotFound("Issue not found.")
            : AppResult<SyncIssueSnapshotDto>.Ok(new SyncIssueSnapshotDto(issue.Id, issue.Detail, issue.Snapshot));
    }

    public async Task<AppResult> ResolveAsync(Guid issueId, ResolveSyncIssueRequest request, CancellationToken cancellationToken)
    {
        SyncRunIssue? issue = await store.FindAsync(currentUser.OrganizationId, issueId, cancellationToken);
        if (issue is null)
        {
            return AppResult.NotFound("Issue not found.");
        }

        SyncIssueState nextState = request.Dismiss ? SyncIssueState.Dismissed : SyncIssueState.Resolved;
        Close(issue, nextState, request.Note);

        // Close any pre-existing open duplicates for the same record (or same run-level failure on the same account/loop)
        // so resolving once never leaves an identical twin behind.
        if (issue.SyncRun is SyncRun run)
        {
            string code = EffectiveCode(issue);
            string? reference = Text.TrimToNull(issue.ExternalReference);
            IReadOnlyList<SyncRunIssue> siblings = await store.ListOpenByPlatformAsync(currentUser.OrganizationId, run.Platform, cancellationToken);
            foreach (SyncRunIssue sibling in siblings)
            {
                if (sibling.Id == issue.Id || EffectiveCode(sibling) != code)
                {
                    continue;
                }

                bool sameRecord = reference is not null
                    && string.Equals(Text.TrimToNull(sibling.ExternalReference), reference, StringComparison.OrdinalIgnoreCase);
                bool sameRunFailure = reference is null
                    && code == SyncIssueCodes.RunFailed
                    && sibling.SyncRun?.ChannelAccountId == run.ChannelAccountId
                    && sibling.SyncRun?.Loop == run.Loop;

                if (sameRecord || sameRunFailure)
                {
                    Close(sibling, nextState, request.Note);
                }
            }
        }

        await store.SaveChangesAsync(cancellationToken);
        return AppResult.Ok();
    }

    public async Task<AppResult<int>> ResolveGroupAsync(ResolveSyncIssueGroupRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Platform))
        {
            return AppResult<int>.Validation("Name the marketplace.");
        }

        string targetCode = string.IsNullOrWhiteSpace(request.Code) ? SyncIssueCodes.Other : request.Code.Trim().ToUpperInvariant();
        IReadOnlyList<SyncRunIssue> open = await store.ListOpenByPlatformAsync(currentUser.OrganizationId, request.Platform, cancellationToken);
        List<SyncRunIssue> matching = [.. open.Where(issue => EffectiveCode(issue) == targetCode)];
        foreach (SyncRunIssue issue in matching)
        {
            Close(issue, request.Dismiss ? SyncIssueState.Dismissed : SyncIssueState.Resolved, request.Note);
        }

        await store.SaveChangesAsync(cancellationToken);
        return AppResult<int>.Ok(matching.Count);
    }

    /// <summary>Asks for a fresh scan of the account the issue came from. The issue stays open until that scan shows it gone.</summary>
    public async Task<AppResult<RequestScanResultDto>> RetryAsync(Guid issueId, CancellationToken cancellationToken)
    {
        SyncRunIssue? issue = await store.FindAsync(currentUser.OrganizationId, issueId, cancellationToken);
        if (issue?.SyncRun is not SyncRun run)
        {
            return AppResult<RequestScanResultDto>.NotFound("Issue not found.");
        }

        if (run.ChannelAccountId is not Guid accountId)
        {
            return AppResult<RequestScanResultDto>.Validation("This issue came from a file import. Import a corrected file instead.");
        }

        SyncScanScope scope = run.Loop == SyncLoopKind.Listings ? SyncScanScope.Listings : SyncScanScope.Sales;
        AppResult<RequestScanResultDto> result = await hub.RequestScanAsync(new RequestScanRequest(scope, accountId), cancellationToken);
        if (result.Status == AppResultStatus.Ok)
        {
            issue.Resolution = $"Retry requested {clock.GetUtcNow():yyyy-MM-dd HH:mm} UTC.";
            await store.SaveChangesAsync(cancellationToken);
        }

        return result;
    }

    private void Close(SyncRunIssue issue, SyncIssueState state, string? note)
    {
        issue.State = state;
        issue.ResolvedAt = clock.GetUtcNow();
        issue.ResolvedByUserId = currentUser.UserId;
        issue.Resolution = Text.Fit(Text.TrimToNull(note), 500) ?? (state == SyncIssueState.Dismissed ? "Dismissed." : "Resolved.");
    }

    private static string EffectiveCode(SyncRunIssue issue) =>
        SyncIssueCodes.Effective(issue.Code, issue.Message, issue.Severity == SyncIssueSeverity.Error);

    private static string CollapseKey(SyncIssueRow row, string code)
    {
        string? reference = Text.TrimToNull(row.Issue.ExternalReference);
        if (reference is not null)
        {
            return $"{row.ChannelAccountId}|{row.Loop}|{reference}";
        }

        if (code == SyncIssueCodes.RunFailed)
        {
            return $"{row.ChannelAccountId}|{row.Loop}|RUN_FAILED";
        }

        return row.Issue.Id.ToString("N");
    }

    private static SyncIssueDto Collapse(IGrouping<string, SyncIssueRow> bucket)
    {
        List<SyncIssueRow> ordered = [.. bucket.OrderByDescending(row => row.Issue.CreatedAt)];
        SyncIssueRow latest = ordered[0];
        string code = EffectiveCode(latest.Issue);
        int totalAttempts = Math.Min(100, ordered.Sum(row => Math.Max(1, row.Issue.Attempts)));
        bool hasSnapshot = ordered.Any(row => row.Issue.Snapshot is not null);
        string? detail = ordered.Select(row => row.Issue.Detail).FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));
        string? note = ordered.Select(row => row.Issue.Resolution).FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));

        return new SyncIssueDto(
            latest.Issue.Id,
            latest.Issue.SyncRunId,
            latest.AccountName,
            latest.Loop,
            ordered.Any(row => row.Issue.Severity == SyncIssueSeverity.Error) ? SyncIssueSeverity.Error : latest.Issue.Severity,
            latest.Issue.ExternalReference,
            latest.Issue.Message,
            latest.Issue.Step,
            totalAttempts,
            detail,
            hasSnapshot,
            latest.Issue.Fix ?? SyncIssueCodes.Describe(code).Fix,
            note,
            latest.Issue.CreatedAt);
    }
}
