using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Channels;

/// <summary>The operator's side of listing tasks: approving, listing and cancelling them.</summary>
public sealed class ListingTaskService(IChannelCoverageStore store, ICurrentUserContext currentUser, TimeProvider clock)
{
    public const int MaxPerRequest = 100;
    private const decimal MaxPrice = 1_000_000m;

    public async Task<IReadOnlyList<ListingTaskDto>> ListPendingAsync(CancellationToken cancellationToken) =>
        [.. (await store.ListPendingTasksAsync(currentUser.OrganizationId, cancellationToken)).OrderBy(task => task.ApprovedAt).Select(Describe)];

    public async Task<AppResult<ApproveListingTasksResultDto>> ApproveAsync(ApproveListingTasksRequest request, CancellationToken cancellationToken)
    {
        ApproveListingTaskInput[] inputs = [.. request.Tasks ?? []];
        if (inputs.Length is 0 or > MaxPerRequest)
        {
            return AppResult<ApproveListingTasksResultDto>.Validation($"Choose between 1 and {MaxPerRequest} listings.");
        }

        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        Dictionary<Guid, ChannelAccount> accounts = (await store.ListAccountsAsync(organizationId, cancellationToken)).ToDictionary(account => account.Id);
        Dictionary<Guid, InventoryItem> items = (await store.FindItemsAsync(
            organizationId, [.. inputs.Select(input => input.InventoryItemId).Distinct()], cancellationToken)).ToDictionary(item => item.Id);
        HashSet<(Guid, Guid)> busy = [.. (await store.ListPendingTasksAsync(organizationId, cancellationToken)).Select(task => (task.InventoryItemId, task.ChannelAccountId))];
        Dictionary<string, IReadOnlyList<PlatformListing>> unmatched = [];

        List<ListingTask> approved = [];
        List<CoverageRefusalDto> refused = [];
        foreach (ApproveListingTaskInput input in inputs)
        {
            if (!items.TryGetValue(input.InventoryItemId, out InventoryItem? item) || !accounts.TryGetValue(input.ChannelAccountId, out ChannelAccount? account))
            {
                refused.Add(new CoverageRefusalDto(input.InventoryItemId, input.ChannelAccountId, "That item or account was not found."));
                continue;
            }

            if (Refusal(input, item, account) is string reason)
            {
                refused.Add(new CoverageRefusalDto(item.Id, account.Id, reason));
                continue;
            }

            if (input is { Action: ListingTaskAction.Post, AllowPossibleDuplicate: false })
            {
                if (!unmatched.TryGetValue(account.Channel, out IReadOnlyList<PlatformListing>? listings))
                {
                    unmatched[account.Channel] = listings = await store.ListUnmatchedAsync(organizationId, account.Channel, cancellationToken);
                }

                if (listings.FirstOrDefault(listing => ChannelCoverageService.OnAccount(listing, account.Id)
                    && ChannelCoverageService.Score(item, listing) >= ListingMatchScorer.Strong) is PlatformListing twin)
                {
                    refused.Add(new CoverageRefusalDto(item.Id, account.Id, $"It looks already listed there: “{twin.Title}”.", PossibleDuplicate: true));
                    continue;
                }
            }

            if (!busy.Add((item.Id, account.Id)))
            {
                refused.Add(new CoverageRefusalDto(item.Id, account.Id, "A change is already approved for it there."));
                continue;
            }

            string? title = Text.Fit(input.Title, 300);
            string? description = Text.Fit(input.Description, 4000);
            decimal? price = input.Action switch
            {
                ListingTaskAction.Delist => null,
                ListingTaskAction.Update => input.Price ?? (title is null && description is null ? StorePublishing.ShelfPrice(item) : null),
                _ => input.Price ?? StorePublishing.ShelfPrice(item),
            };
            ListingTask task = new()
            {
                OrganizationId = organizationId,
                InventoryItemId = item.Id,
                InventoryItem = item,
                ChannelAccountId = account.Id,
                ChannelAccount = account,
                Action = input.Action,
                ExecutionMode = input.ExecutionMode ?? account.ExecutionModeFor(input.Action),
                Price = price,
                Title = input.Action == ListingTaskAction.Delist ? null : title,
                Description = input.Action == ListingTaskAction.Delist ? null : description,
                Rationale = Text.Fit(input.Rationale, 500),
                Source = Text.Fit(input.Source, 60) ?? "Operator",
                ApprovedByUserId = currentUser.UserId,
                ApprovedAt = now,
            };
            store.Add(task);
            approved.Add(task);
        }

        return await store.TrySaveChangesAsync(cancellationToken)
            ? AppResult<ApproveListingTasksResultDto>.Ok(new ApproveListingTasksResultDto([.. approved.Select(Describe)], refused))
            : AppResult<ApproveListingTasksResultDto>.Conflict("Someone approved one of these a moment ago. Reload to see where they stand.");
    }

    public async Task<AppResult<ListingTaskDto>> CancelAsync(Guid taskId, CancellationToken cancellationToken)
    {
        ListingTask? task = await store.FindTaskAsync(currentUser.OrganizationId, taskId, cancellationToken);
        if (task is null)
        {
            return AppResult<ListingTaskDto>.NotFound("That task was not found.");
        }

        if (!task.IsPending)
        {
            return AppResult<ListingTaskDto>.Conflict("That task is already finished.");
        }

        task.Finish(ListingTaskStatus.Cancelled, "Cancelled in HaulScout.", clock.GetUtcNow());
        return await store.TrySaveChangesAsync(cancellationToken)
            ? AppResult<ListingTaskDto>.Ok(Describe(task))
            : AppResult<ListingTaskDto>.Conflict("That task changed a moment ago. Reload to see where it stands.");
    }

    /// <summary>Why a change makes no sense for the item as it stands now — asked when approved and again when opened.</summary>
    internal static string? Refusal(ListingTaskAction action, InventoryItem item, ChannelAccount account)
    {
        if (ListingPlatforms.Find(account.Channel) is null)
        {
            return $"HaulScout cannot open {account.Channel} listings yet. Change it there and record it here.";
        }

        ChannelCoverageState state = ChannelPresence.StateOn(account, [.. item.ChannelListings]);
        if (action == ListingTaskAction.Delist)
        {
            return state is ChannelCoverageState.Live or ChannelCoverageState.PendingDelist ? null : $"It is not live on {account.DisplayName}.";
        }

        // Not for sale: sold, removed, returned and not yet checked back in, or still in intake.
        if (item.Status is not (InventoryStatus.Listed or InventoryStatus.ReadyToList))
        {
            return "It is not for sale right now.";
        }

        if (action == ListingTaskAction.Update)
        {
            return state == ChannelCoverageState.Live ? null : $"It is not live on {account.DisplayName}.";
        }

        if (!ChannelPresence.IsGap(state))
        {
            return state == ChannelCoverageState.Excluded
                ? $"It is set not to be listed on {account.DisplayName}."
                : $"It is already recorded on {account.Channel}.";
        }

        return StorePublishing.ReasonsItCannotBeListed(item).FirstOrDefault();
    }

    internal static ListingTaskDto Describe(ListingTask task) => new(
        task.Id,
        task.InventoryItemId,
        task.InventoryItem?.Title ?? "Untitled item",
        task.ChannelAccountId,
        task.ChannelAccount?.DisplayName ?? "Account",
        task.ChannelAccount?.Channel ?? "a marketplace",
        task.Action,
        task.Status,
        task.Price,
        task.ApprovedAt,
        task.OpenedAt,
        task.Message,
        task.Title,
        task.Description,
        task.ExecutionMode,
        task.Rationale,
        task.Source);

    private static string? Refusal(ApproveListingTaskInput input, InventoryItem item, ChannelAccount account) =>
        input.Price is <= 0 or > MaxPrice ? "The price must be more than zero." : Refusal(input.Action, item, account);
}
