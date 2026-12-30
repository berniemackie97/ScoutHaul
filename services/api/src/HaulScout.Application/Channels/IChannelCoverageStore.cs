using HaulScout.Domain.Entities;

namespace HaulScout.Application.Channels;

public sealed record CoveragePage(IReadOnlyList<InventoryItem> Items, int Total);

public interface IChannelCoverageStore
{
    /// <summary>Active marketplace accounts, the storefront left out: it follows the item by itself.</summary>
    Task<IReadOnlyList<ChannelAccount>> ListAccountsAsync(Guid organizationId, CancellationToken cancellationToken);

    /// <summary>Items on sale somewhere and missing from an account, with their listings and photo facts (never photo bytes).</summary>
    Task<CoveragePage> BrowseGapsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> accountIds, string? search, int skip, int take, CancellationToken cancellationToken);

    /// <summary>Items missing per account, leaving out those with an approved change already waiting.</summary>
    Task<IReadOnlyDictionary<Guid, int>> CountGapsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> accountIds, CancellationToken cancellationToken);

    /// <summary>Items for update, with their listings and photo facts.</summary>
    Task<IReadOnlyList<InventoryItem>> FindItemsAsync(
        Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken);

    Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken);

    Task<ListingTask?> FindTaskAsync(Guid organizationId, Guid taskId, CancellationToken cancellationToken);

    /// <summary>Live listings on a marketplace not yet matched to any item.</summary>
    Task<IReadOnlyList<PlatformListing>> ListUnmatchedAsync(Guid organizationId, string platform, CancellationToken cancellationToken);

    Task<PlatformListing?> FindPlatformListingAsync(
        Guid organizationId, string platform, string externalListingId, CancellationToken cancellationToken);

    /// <summary>Whether another item is already recorded as this listing.</summary>
    Task<bool> IsClaimedAsync(
        Guid organizationId, Guid accountId, string externalListingId, Guid exceptItemId, CancellationToken cancellationToken);

    /// <summary>What one photo's full-size image is read from: its bytes or its object key.</summary>
    Task<InventoryPhoto?> FindPhotoAsync(Guid organizationId, Guid itemId, Guid photoId, CancellationToken cancellationToken);

    void Add(ListingTask task);

    void Add(ChannelListing listing);

    /// <summary>False when someone else wrote the same record first; nothing from the attempt stays pending.</summary>
    Task<bool> TrySaveChangesAsync(CancellationToken cancellationToken);
}
