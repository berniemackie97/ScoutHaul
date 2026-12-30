using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

public interface IInventoryPhotoStore
{
    /// <summary>The item with its photos loaded — every photo use case works on the whole set, because hero and
    /// ordering are properties of the set rather than of one row.</summary>
    Task<InventoryItem?> FindItemWithPhotosAsync(Guid organizationId, Guid id, CancellationToken cancellationToken);

    /// <summary>Which copy of the photo is current, or null when it is not this organization's.</summary>
    Task<PhotoVersion?> FindPhotoVersionAsync(Guid organizationId, Guid inventoryItemId, Guid photoId, CancellationToken cancellationToken);

    /// <summary>What one of the photo's two images is read from, under the same rule.</summary>
    Task<InventoryPhoto?> LoadPhotoImageAsync(Guid organizationId, Guid inventoryItemId, Guid photoId, bool fullSize, CancellationToken cancellationToken);

    Task AddAsync(InventoryPhoto photo, CancellationToken cancellationToken);

    void Remove(InventoryPhoto photo);

    /// <summary>Reloads an item's photos after a write, so the caller can return the resulting set.</summary>
    Task LoadPhotosAsync(InventoryItem item, CancellationToken cancellationToken);

    Task SaveChangesAsync(CancellationToken cancellationToken);
}
