using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Channels;

/// <summary>Where items are listed and where they are not, and what the operator decides about each gap.</summary>
public sealed class ChannelCoverageService(
    IChannelCoverageStore store,
    ListingRecorder recorder,
    ICurrentUserContext currentUser,
    TimeProvider clock)
{
    public const int MaxTargets = 200;
    private const int MaxPageSize = 100;
    private const int CandidatesShown = 5;
    private const int CandidateFloor = 40;

    public async Task<AppResult<ChannelCoverageDto>> BrowseAsync(
        Guid? accountId, string? search, int page, int pageSize, CancellationToken cancellationToken)
    {
        Guid organizationId = currentUser.OrganizationId;
        page = Math.Clamp(page, 1, 100_000);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);

        IReadOnlyList<ChannelAccount> accounts = await store.ListAccountsAsync(organizationId, cancellationToken);
        if (accountId is not null && accounts.All(account => account.Id != accountId))
        {
            return AppResult<ChannelCoverageDto>.NotFound("That account was not found.");
        }

        Guid[] all = [.. accounts.Select(account => account.Id)];
        Guid[] wanted = accountId is Guid one ? [one] : all;
        CoveragePage found = await store.BrowseGapsAsync(
            organizationId, wanted, Text.TrimToNull(search), (page - 1) * pageSize, pageSize, cancellationToken);
        IReadOnlyDictionary<Guid, int> counts = await store.CountGapsAsync(organizationId, all, cancellationToken);
        ILookup<Guid, ListingTask> tasks = (await store.ListPendingTasksAsync(organizationId, cancellationToken)).ToLookup(task => task.InventoryItemId);

        return AppResult<ChannelCoverageDto>.Ok(new ChannelCoverageDto(
            [.. accounts.Select(account => new CoverageAccountDto(
                account.Id, account.Channel, account.DisplayName, ListingPlatforms.Find(account.Channel) is not null, counts.GetValueOrDefault(account.Id)))],
            [.. found.Items.Select(item => Describe(item, accounts, tasks[item.Id]))],
            found.Total,
            page,
            pageSize));
    }

    /// <summary>Open gaps per account, for the work inbox.</summary>
    public async Task<IReadOnlyList<CoverageAccountDto>> SummaryAsync(CancellationToken cancellationToken)
    {
        IReadOnlyList<ChannelAccount> accounts = await store.ListAccountsAsync(currentUser.OrganizationId, cancellationToken);
        IReadOnlyDictionary<Guid, int> counts = await store.CountGapsAsync(
            currentUser.OrganizationId, [.. accounts.Select(account => account.Id)], cancellationToken);
        return
        [
            .. accounts
                .Select(account => new CoverageAccountDto(
                    account.Id, account.Channel, account.DisplayName, ListingPlatforms.Find(account.Channel) is not null, counts.GetValueOrDefault(account.Id)))
                .Where(account => account.MissingCount > 0),
        ];
    }

    /// <summary>One item on every account, gap or not.</summary>
    public async Task<AppResult<CoverageItemDto>> ForItemAsync(Guid itemId, CancellationToken cancellationToken)
    {
        InventoryItem? item = (await store.FindItemsAsync(currentUser.OrganizationId, [itemId], cancellationToken)).SingleOrDefault();
        if (item is null)
        {
            return AppResult<CoverageItemDto>.NotFound("That item was not found.");
        }

        IReadOnlyList<ChannelAccount> accounts = await store.ListAccountsAsync(currentUser.OrganizationId, cancellationToken);
        IReadOnlyList<ListingTask> tasks = await store.ListPendingTasksAsync(currentUser.OrganizationId, cancellationToken);
        return AppResult<CoverageItemDto>.Ok(Describe(item, accounts, tasks.Where(task => task.InventoryItemId == itemId)));
    }

    /// <summary>Unmatched listings on the account's marketplace that may already be this item.</summary>
    public async Task<AppResult<IReadOnlyList<CoverageCandidateDto>>> CandidatesAsync(Guid itemId, Guid accountId, CancellationToken cancellationToken)
    {
        Guid organizationId = currentUser.OrganizationId;
        InventoryItem? item = (await store.FindItemsAsync(organizationId, [itemId], cancellationToken)).SingleOrDefault();
        ChannelAccount? account = (await store.ListAccountsAsync(organizationId, cancellationToken)).FirstOrDefault(candidate => candidate.Id == accountId);
        if (item is null || account is null)
        {
            return AppResult<IReadOnlyList<CoverageCandidateDto>>.NotFound("That item or account was not found.");
        }

        IReadOnlyList<PlatformListing> unmatched = await store.ListUnmatchedAsync(organizationId, account.Channel, cancellationToken);
        return AppResult<IReadOnlyList<CoverageCandidateDto>>.Ok(
        [
            .. unmatched
                .Where(listing => OnAccount(listing, accountId))
                .Select(listing => (Listing: listing, Score: Score(item, listing)))
                .Where(scored => scored.Score >= CandidateFloor)
                .OrderByDescending(scored => scored.Score)
                .Take(CandidatesShown)
                .Select(scored => new CoverageCandidateDto(
                    scored.Listing.Id, scored.Listing.Title, scored.Listing.Price, scored.Listing.Url, scored.Listing.PrimaryImageUrl, scored.Score)),
        ]);
    }

    public async Task<AppResult<DecideCoverageResultDto>> DecideAsync(DecideCoverageRequest request, CancellationToken cancellationToken)
    {
        CoverageTarget[] targets = [.. (request.Targets ?? []).Distinct()];
        if (targets.Length is 0 or > MaxTargets)
        {
            return AppResult<DecideCoverageResultDto>.Validation($"Choose between 1 and {MaxTargets} listings.");
        }

        if (targets.Length > 1 && (request.Url is not null || request.Price is not null))
        {
            return AppResult<DecideCoverageResultDto>.Validation("A link or price belongs to one listing.");
        }

        if (request.Price < 0)
        {
            return AppResult<DecideCoverageResultDto>.Validation("A price cannot be negative.");
        }

        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        Dictionary<Guid, ChannelAccount> accounts = (await store.ListAccountsAsync(organizationId, cancellationToken)).ToDictionary(account => account.Id);
        Dictionary<Guid, InventoryItem> items = (await store.FindItemsAsync(
            organizationId, [.. targets.Select(target => target.InventoryItemId).Distinct()], cancellationToken)).ToDictionary(item => item.Id);
        IReadOnlyList<ListingTask> pending = await store.ListPendingTasksAsync(organizationId, cancellationToken);

        int changed = 0;
        List<CoverageRefusalDto> refused = [];
        foreach (CoverageTarget target in targets)
        {
            if (!items.TryGetValue(target.InventoryItemId, out InventoryItem? item) || !accounts.TryGetValue(target.ChannelAccountId, out ChannelAccount? account))
            {
                refused.Add(new CoverageRefusalDto(target.InventoryItemId, target.ChannelAccountId, "That item or account was not found."));
                continue;
            }

            ListingTask? task = pending.FirstOrDefault(candidate => candidate.InventoryItemId == item.Id && candidate.ChannelAccountId == account.Id);
            AppResult outcome = task?.Status == ListingTaskStatus.Open
                ? AppResult.Conflict("It is open in a browser right now. Finish or close it there first.")
                : await ApplyAsync(request, item, account, now, cancellationToken);
            if (outcome.Status != AppResultStatus.Ok)
            {
                refused.Add(new CoverageRefusalDto(item.Id, account.Id, outcome.Message ?? "It could not be changed."));
                continue;
            }

            task?.Finish(ListingTaskStatus.Cancelled, "Settled without posting.", now);
            changed++;
        }

        return await store.TrySaveChangesAsync(cancellationToken)
            ? AppResult<DecideCoverageResultDto>.Ok(new DecideCoverageResultDto(changed, refused))
            : AppResult<DecideCoverageResultDto>.Conflict("Someone changed one of these a moment ago. Reload to see where they stand.");
    }

    internal static int Score(InventoryItem item, PlatformListing listing) => ListingMatchScorer.Score(
        new MatchListing(listing.Title, listing.Brand, listing.Size, listing.Color, listing.CategoryName, listing.Price, listing.ExternalListingId),
        new MatchCandidate(
            item.Id, item.Title, item.Brand, item.Category, item.Colors, item.SizeSystem, item.SizeValue, item.EstimatedSalePrice,
            IsSold: false, ListedOnThisChannel: false, SameListing: false)).Score;

    internal static bool OnAccount(PlatformListing listing, Guid accountId) =>
        listing.ChannelAccountId is null || listing.ChannelAccountId == accountId;

    private async Task<AppResult> ApplyAsync(
        DecideCoverageRequest request, InventoryItem item, ChannelAccount account, DateTimeOffset now, CancellationToken cancellationToken)
    {
        ChannelListing? listing = item.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == account.Id);
        if (listing is not null && (ChannelPresence.IsLive(listing.Status) || listing.Status == ChannelListingStatus.Sold))
        {
            return AppResult.Conflict($"It is already recorded on {account.DisplayName}.");
        }

        switch (request.Decision)
        {
            case CoverageDecision.AlreadyListed:
                return await recorder.RecordLiveAsync(item, account, request.Price, request.Url, now, cancellationToken);

            case CoverageDecision.NotHere:
                if (listing is null)
                {
                    listing = new ChannelListing { OrganizationId = item.OrganizationId, InventoryItemId = item.Id, ChannelAccountId = account.Id };
                    store.Add(listing);
                }

                listing.Status = ChannelListingStatus.Excluded;
                listing.LastSyncedAt = now;
                return AppResult.Ok();

            case CoverageDecision.AskAgain when listing?.Status == ChannelListingStatus.Excluded:
                listing.Status = ChannelListingStatus.NotListed;
                listing.LastSyncedAt = now;
                return AppResult.Ok();

            default:
                return AppResult.Validation("It was not set aside.");
        }
    }

    private static CoverageItemDto Describe(InventoryItem item, IReadOnlyList<ChannelAccount> accounts, IEnumerable<ListingTask> pending)
    {
        Dictionary<Guid, ListingTask> tasks = pending.ToDictionary(task => task.ChannelAccountId);
        InventoryPhoto? hero = item.Photos.OrderByDescending(photo => photo.IsHero).ThenBy(photo => photo.SortOrder).FirstOrDefault();
        return new CoverageItemDto(
            item.Id,
            item.Title,
            hero is null ? null : InventoryPhotoSet.ThumbnailUrl(item.Id, hero.Id),
            StorePublishing.ShelfPrice(item),
            StorePublishing.ReasonsItCannotBeListed(item),
            [
                .. accounts.Select(account =>
                {
                    ChannelListing? listing = item.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == account.Id);
                    ListingTask? task = tasks.GetValueOrDefault(account.Id);
                    return new CoverageCellDto(
                        account.Id,
                        ChannelPresence.StateOn(account, [.. item.ChannelListings]),
                        listing?.ListedPrice,
                        listing?.ExternalUrl,
                        task?.Id,
                        task?.Action,
                        task?.Status);
                }),
            ]);
    }
}
