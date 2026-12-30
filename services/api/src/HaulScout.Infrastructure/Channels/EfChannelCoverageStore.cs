using Microsoft.EntityFrameworkCore;
using Npgsql;
using HaulScout.Application.Channels;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Infrastructure.Channels;

public sealed class EfChannelCoverageStore(HaulScoutDbContext db) : IChannelCoverageStore
{
    private const int MaxUnmatched = 1000;

    public async Task<IReadOnlyList<ChannelAccount>> ListAccountsAsync(Guid organizationId, CancellationToken cancellationToken) =>
        await db.ChannelAccounts
            .Where(account => account.OrganizationId == organizationId && account.IsActive && !account.IsNativelySynced)
            .OrderBy(account => account.Channel).ThenBy(account => account.DisplayName)
            .ToListAsync(cancellationToken);

    public async Task<CoveragePage> BrowseGapsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> accountIds, string? search, int skip, int take, CancellationToken cancellationToken)
    {
        IQueryable<Gap> gaps = Gaps(organizationId).Where(gap => accountIds.Contains(gap.AccountId));
        IQueryable<InventoryItem> query = OnSale(organizationId).Where(item => gaps.Any(gap => gap.ItemId == item.Id));
        if (search is not null)
        {
            string term = search.ToLowerInvariant();
            query = query.Where(item => item.Title.ToLower().Contains(term) || (item.Brand != null && item.Brand.ToLower().Contains(term)));
        }

        int total = await query.CountAsync(cancellationToken);
        List<Guid> ids = await query
            .OrderBy(item => item.ListedAt ?? item.CreatedAt).ThenBy(item => item.Id)
            .Skip(skip).Take(take)
            .Select(item => item.Id)
            .ToListAsync(cancellationToken);
        Dictionary<Guid, InventoryItem> items = (await FindItemsAsync(organizationId, ids, cancellationToken)).ToDictionary(item => item.Id);
        return new CoveragePage([.. ids.Where(items.ContainsKey).Select(id => items[id])], total);
    }

    public async Task<IReadOnlyDictionary<Guid, int>> CountGapsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> accountIds, CancellationToken cancellationToken) =>
        await Gaps(organizationId)
            .Where(gap => accountIds.Contains(gap.AccountId)
                && !db.ListingTasks.Any(task => task.InventoryItemId == gap.ItemId
                    && task.ChannelAccountId == gap.AccountId
                    && (task.Status == ListingTaskStatus.Approved || task.Status == ListingTaskStatus.Open)))
            .GroupBy(gap => gap.AccountId)
            .Select(group => new { group.Key, Count = group.Count() })
            .ToDictionaryAsync(group => group.Key, group => group.Count, cancellationToken);

    public async Task<IReadOnlyList<InventoryItem>> FindItemsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken) =>
        itemIds.Count == 0
            ? []
            : await db.InventoryItems
                .Include(item => item.Photos)
                .Include(item => item.ChannelListings).ThenInclude(listing => listing.ChannelAccount)
                .AsSplitQuery()
                .Where(item => item.OrganizationId == organizationId && itemIds.Contains(item.Id))
                .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken) =>
        await db.ListingTasks
            .Include(task => task.InventoryItem)
            .Include(task => task.ChannelAccount)
            .Where(task => task.OrganizationId == organizationId
                && (task.Status == ListingTaskStatus.Approved || task.Status == ListingTaskStatus.Open))
            .ToListAsync(cancellationToken);

    public Task<ListingTask?> FindTaskAsync(Guid organizationId, Guid taskId, CancellationToken cancellationToken) =>
        db.ListingTasks
            .Include(task => task.InventoryItem)
            .Include(task => task.ChannelAccount)
            .SingleOrDefaultAsync(task => task.OrganizationId == organizationId && task.Id == taskId, cancellationToken);

    public async Task<IReadOnlyList<PlatformListing>> ListUnmatchedAsync(Guid organizationId, string platform, CancellationToken cancellationToken)
    {
        string lowered = platform.ToLowerInvariant();
        return await db.PlatformListings.AsNoTracking()
            .Where(listing => listing.OrganizationId == organizationId
                && listing.Platform.ToLower() == lowered
                && listing.Status == PlatformListingStatus.Active
                && listing.ReconcileStatus == PlatformListingReconcileStatus.Pending)
            .OrderByDescending(listing => listing.ScrapedAt)
            .Take(MaxUnmatched)
            .ToListAsync(cancellationToken);
    }

    public Task<PlatformListing?> FindPlatformListingAsync(
        Guid organizationId, string platform, string externalListingId, CancellationToken cancellationToken) =>
        db.PlatformListings.FirstOrDefaultAsync(
            listing => listing.OrganizationId == organizationId && listing.Platform == platform && listing.ExternalListingId == externalListingId,
            cancellationToken);

    public Task<bool> IsClaimedAsync(
        Guid organizationId, Guid accountId, string externalListingId, Guid exceptItemId, CancellationToken cancellationToken) =>
        db.ChannelListings.AnyAsync(
            listing => listing.OrganizationId == organizationId
                && listing.ChannelAccountId == accountId
                && listing.ExternalListingId == externalListingId
                && listing.InventoryItemId != exceptItemId,
            cancellationToken);

    public Task<InventoryPhoto?> FindPhotoAsync(Guid organizationId, Guid itemId, Guid photoId, CancellationToken cancellationToken) =>
        db.InventoryPhotos
            .AsNoTracking()
            .Where(photo => photo.OrganizationId == organizationId && photo.InventoryItemId == itemId && photo.Id == photoId)
            .SelectImage(fullSize: true)
            .SingleOrDefaultAsync(cancellationToken);

    public void Add(ListingTask task) => db.ListingTasks.Add(task);

    public void Add(ChannelListing listing) => db.ChannelListings.Add(listing);

    public async Task<bool> TrySaveChangesAsync(CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (Exception exception) when (exception is DbUpdateConcurrencyException
            || exception is DbUpdateException { InnerException: PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } })
        {
            db.ChangeTracker.Clear();
            return false;
        }
    }

    /// <summary>On sale: listed, or ready and already live on some channel.</summary>
    private IQueryable<InventoryItem> OnSale(Guid organizationId) =>
        db.InventoryItems.Where(item => item.OrganizationId == organizationId
            && !item.IsArchived
            && (item.Status == InventoryStatus.Listed
                || (item.Status == InventoryStatus.ReadyToList
                    && item.ChannelListings.Any(listing => listing.Status == ChannelListingStatus.Active))));

    /// <summary>The query form of <see cref="ChannelPresence.IsGap"/> over <see cref="ChannelPresence.StateOn"/>.</summary>
    private IQueryable<Gap> Gaps(Guid organizationId) =>
        from item in OnSale(organizationId)
        from account in db.ChannelAccounts
        where account.OrganizationId == organizationId
            && account.IsActive
            && !account.IsNativelySynced
            && !db.ChannelListings.Any(listing => listing.InventoryItemId == item.Id
                && listing.ChannelAccountId == account.Id
                && (listing.Status == ChannelListingStatus.Excluded || listing.Status == ChannelListingStatus.Sold))
            && !db.ChannelListings.Any(listing => listing.InventoryItemId == item.Id
                && listing.ChannelAccount!.Channel == account.Channel
                && (listing.Status == ChannelListingStatus.Active || listing.Status == ChannelListingStatus.PendingDelist))
        select new Gap { ItemId = item.Id, AccountId = account.Id };

    private sealed class Gap
    {
        public Guid ItemId { get; init; }
        public Guid AccountId { get; init; }
    }
}
