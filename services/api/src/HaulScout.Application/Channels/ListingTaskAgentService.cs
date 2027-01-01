using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Organizations;
using HaulScout.Application.Security;
using HaulScout.Application.Sync.Agents;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using Microsoft.Extensions.Options;

namespace HaulScout.Application.Channels;

/// <summary>
/// The extension's side of listing tasks. It opens an approved task, fills the form, and reports what the person
/// confirmed. Every step is checked again here: an approval can be hours old and the item sold since.
/// </summary>
public sealed class ListingTaskAgentService(
    IChannelCoverageStore store,
    ListingRecorder recorder,
    IInventoryPhotoBlobStore photos,
    ISyncAgentStore agents,
    ISyncAgentContext agent,
    ICurrentUserContext currentUser,
    IOrganizationAuthorizer access,
    TimeProvider clock,
    IOptions<SyncAgentOptions> options)
{
    public async Task<AppResult<IReadOnlyList<ListingTaskDto>>> ListAsync(CancellationToken cancellationToken)
    {
        if (await NotPermittedAsync(cancellationToken) is AppResult refused)
        {
            return AppResult<IReadOnlyList<ListingTaskDto>>.Refused(refused);
        }

        DateTimeOffset now = clock.GetUtcNow();
        IReadOnlyList<ListingTask> pending = await store.ListPendingTasksAsync(currentUser.OrganizationId, cancellationToken);
        return AppResult<IReadOnlyList<ListingTaskDto>>.Ok(
            [.. pending.Where(task => !task.IsHeldByAnother(agent.AgentId, now)).OrderBy(task => task.ApprovedAt).Select(ListingTaskService.Describe)]);
    }

    public async Task<AppResult<AgentListingTaskDto>> OpenAsync(Guid taskId, OpenListingTaskRequest request, CancellationToken cancellationToken)
    {
        if (await NotPermittedAsync(cancellationToken) is AppResult notPermitted)
        {
            return AppResult<AgentListingTaskDto>.Refused(notPermitted);
        }

        DateTimeOffset now = clock.GetUtcNow();
        (ListingTask? task, InventoryItem? item) = await FindAsync(taskId, cancellationToken);
        if (task is null || item is null)
        {
            return AppResult<AgentListingTaskDto>.NotFound("That task was not found.");
        }

        if (!task.IsPending)
        {
            return AppResult<AgentListingTaskDto>.Conflict("That task is already finished.", AppErrorCode.SyncRunFinished);
        }

        if (task.IsHeldByAnother(agent.AgentId, now))
        {
            return AppResult<AgentListingTaskDto>.Conflict("It is open in another browser.", AppErrorCode.SyncLeaseHeld);
        }

        ChannelAccount account = task.ChannelAccount!;
        if (await UnavailableAsync(account, request, cancellationToken) is AppResult unavailable)
        {
            return AppResult<AgentListingTaskDto>.Refused(unavailable);
        }

        if (ListingTaskService.Refusal(task.Action, item, account) is string reason)
        {
            task.Finish(ListingTaskStatus.Cancelled, Text.Clip(reason, 500), now);
            await store.TrySaveChangesAsync(cancellationToken);
            return AppResult<AgentListingTaskDto>.Conflict(reason);
        }

        task.Open(agent.AgentId, now);
        if (!await store.TrySaveChangesAsync(cancellationToken))
        {
            return AppResult<AgentListingTaskDto>.Conflict("It changed a moment ago. Try again.", AppErrorCode.SyncLeaseHeld);
        }

        ChannelListing? listing = item.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == account.Id);
        return AppResult<AgentListingTaskDto>.Ok(new AgentListingTaskDto(
            ListingTaskService.Describe(task),
            listing?.ExternalListingId,
            listing?.ExternalUrl,
            Draft(task, item),
            task.ExecutionMode));
    }

    /// <summary>The person says they submitted it on the marketplace.</summary>
    public async Task<AppResult<ListingTaskDto>> CompleteAsync(Guid taskId, CompleteListingTaskRequest request, CancellationToken cancellationToken)
    {
        (ListingTask? task, InventoryItem? item, AppResult? refused) = await HeldAsync(taskId, cancellationToken);
        if (refused is not null)
        {
            return AppResult<ListingTaskDto>.Refused(refused);
        }

        DateTimeOffset now = clock.GetUtcNow();
        ChannelListing? listing = item!.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == task!.ChannelAccountId);
        switch (task!.Action)
        {
            case ListingTaskAction.Post:
                AppResult recorded = await recorder.RecordLiveAsync(item, task.ChannelAccount!, task.Price, request.ListingUrl, now, cancellationToken);
                if (recorded.Status != AppResultStatus.Ok)
                {
                    return AppResult<ListingTaskDto>.Refused(recorded);
                }

                break;

            case ListingTaskAction.Update when listing is not null:
                if (task.Price is decimal newPrice && listing.ListedPrice != newPrice)
                {
                    listing.ListedPrice = newPrice;
                    listing.LastPriceChangedAt = now;
                }

                if (!string.IsNullOrWhiteSpace(task.Title))
                {
                    listing.CurrentTitle = task.Title;
                    listing.LastCopyChangedAt = now;
                }

                if (!string.IsNullOrWhiteSpace(task.Description))
                {
                    listing.CurrentDescription = task.Description;
                    listing.LastCopyChangedAt = now;
                }

                listing.LastSyncedAt = now;
                break;

            // A sale recorded meanwhile already settled it; sold never goes back to merely delisted.
            case ListingTaskAction.Delist when listing is not null && ChannelPresence.IsLive(listing.Status):
                listing.Status = ChannelListingStatus.Delisted;
                listing.LastSyncedAt = now;
                break;
        }

        task.Finish(ListingTaskStatus.Done, null, now);
        return await store.TrySaveChangesAsync(cancellationToken)
            ? AppResult<ListingTaskDto>.Ok(ListingTaskService.Describe(task))
            : AppResult<ListingTaskDto>.Conflict("It changed a moment ago. Try again.");
    }

    /// <summary>Not done: back to waiting, with why.</summary>
    public async Task<AppResult<ListingTaskDto>> ReleaseAsync(Guid taskId, ReleaseListingTaskRequest request, CancellationToken cancellationToken)
    {
        (ListingTask? task, _, AppResult? refused) = await HeldAsync(taskId, cancellationToken);
        if (refused is not null)
        {
            return AppResult<ListingTaskDto>.Refused(refused);
        }

        task!.Release(Text.Fit(request.Message, 500));
        return await store.TrySaveChangesAsync(cancellationToken)
            ? AppResult<ListingTaskDto>.Ok(ListingTaskService.Describe(task))
            : AppResult<ListingTaskDto>.Conflict("It changed a moment ago.");
    }

    /// <summary>A photo of the item being posted — only while this browser holds the task.</summary>
    public async Task<PhotoBytes?> PhotoAsync(Guid taskId, Guid photoId, CancellationToken cancellationToken)
    {
        (ListingTask? task, _, AppResult? refused) = await HeldAsync(taskId, cancellationToken);
        if (refused is not null || task!.Action != ListingTaskAction.Post)
        {
            return null;
        }

        InventoryPhoto? photo = await store.FindPhotoAsync(currentUser.OrganizationId, task.InventoryItemId, photoId, cancellationToken);
        return photo is null ? null : await photos.ReadOriginalAsync(photo, cancellationToken);
    }

    private static ListingDraftDto Draft(ListingTask task, InventoryItem item)
    {
        List<string> changed = task.Action switch
        {
            ListingTaskAction.Post => ["photos", "title", "description", "price"],
            ListingTaskAction.Update => BuildChangedFields(task),
            _ => [],
        };

        return new(
            task.Title ?? item.Title,
            task.Description ?? item.Description,
            task.Price,
            item.Brand,
            item.Category,
            item.Condition,
            item.SizeValue,
            item.Colors,
            task.Action != ListingTaskAction.Post
                ? []
                : [
                    .. item.Photos
                        .OrderByDescending(photo => photo.IsHero).ThenBy(photo => photo.SortOrder)
                        .Take(ListingPlatforms.Find(task.ChannelAccount!.Channel)!.MaxPhotos)
                        .Select(photo => photo.Id),
                ],
            item.Barcode ?? item.ManufacturerPartNumber ?? item.StorageLocation,
            changed);
    }

    private static List<string> BuildChangedFields(ListingTask task)
    {
        List<string> fields = [];
        if (task.Title is not null) fields.Add("title");
        if (task.Description is not null) fields.Add("description");
        if (task.Price is not null) fields.Add("price");
        if (fields.Count == 0) fields.Add("price");
        return fields;
    }

    private async Task<(ListingTask? Task, InventoryItem? Item)> FindAsync(Guid taskId, CancellationToken cancellationToken)
    {
        ListingTask? task = await store.FindTaskAsync(currentUser.OrganizationId, taskId, cancellationToken);
        InventoryItem? item = task is null
            ? null
            : (await store.FindItemsAsync(currentUser.OrganizationId, [task.InventoryItemId], cancellationToken)).SingleOrDefault();
        return (task, item);
    }

    private async Task<(ListingTask? Task, InventoryItem? Item, AppResult? Refused)> HeldAsync(Guid taskId, CancellationToken cancellationToken)
    {
        if (await NotPermittedAsync(cancellationToken) is AppResult notPermitted)
        {
            return (null, null, notPermitted);
        }

        (ListingTask? task, InventoryItem? item) = await FindAsync(taskId, cancellationToken);
        if (task is null || item is null)
        {
            return (null, null, AppResult.NotFound("That task was not found."));
        }

        return task.IsHeldBy(agent.AgentId)
            ? (task, item, null)
            : (null, null, AppResult.Conflict("This browser no longer has that task.", AppErrorCode.SyncLeaseLost));
    }

    private async Task<AppResult?> NotPermittedAsync(CancellationToken cancellationToken) =>
        await access.HasPermission(currentUser.OrganizationId, HaulScoutPermissions.ManageListings, cancellationToken)
            ? null
            : AppResult.Validation(
                "The person who paired this browser can no longer manage listings. Pair it again as someone who can.", AppErrorCode.SyncNotPermitted);

    private async Task<AppResult?> UnavailableAsync(ChannelAccount account, OpenListingTaskRequest request, CancellationToken cancellationToken)
    {
        if (!account.IsActive)
        {
            return AppResult.Validation($"{account.DisplayName} is switched off in Channels.", AppErrorCode.SyncUnavailable);
        }

        string? version = (await agents.FindAgentAsync(currentUser.OrganizationId, agent.AgentId, cancellationToken))?.ExtensionVersion;
        SyncPlatformSwitch toggle = options.Value.For(account.Channel);
        if (!toggle.AllowsVersion(version))
        {
            return AppResult.Validation(toggle.DisabledReason ?? $"{account.Channel} is switched off for now.", AppErrorCode.SyncUnavailable);
        }

        // A marketplace with no sync adapter cannot say who is signed in; the person sees the page and is the check.
        if (SyncPlatforms.Find(account.Channel) is null)
        {
            return null;
        }

        if (!account.IsBound)
        {
            return AppResult.Validation($"{account.DisplayName} is not bound to a {account.Channel} account yet. Bind it under Sync.", AppErrorCode.SyncNotBound);
        }

        return SyncWorkPlanner.SameMarketplaceUser(request.SignedInAs, account.BoundUsername)
            ? null
            : AppResult.Validation(
                $"This browser is signed in to {account.Channel} as {Text.TrimToNull(request.SignedInAs) ?? "nobody"}, but {account.DisplayName} is {account.BoundUsername}.",
                AppErrorCode.SyncWrongAccount);
    }
}
