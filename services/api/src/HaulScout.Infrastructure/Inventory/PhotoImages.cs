using HaulScout.Domain.Entities;

namespace HaulScout.Infrastructure.Inventory;

internal static class PhotoImages
{
    /// <summary>
    /// The photo with one image's column and key. The other image is left out: the original can be megabytes that a
    /// thumbnail request would only throw away. The result is a copy to read from, never one to save.
    /// </summary>
    public static IQueryable<InventoryPhoto> SelectImage(this IQueryable<InventoryPhoto> photos, bool fullSize) => fullSize
        ? photos.Select(photo => new InventoryPhoto
        {
            Id = photo.Id,
            OrganizationId = photo.OrganizationId,
            ContentType = photo.ContentType,
            OriginalObjectKey = photo.OriginalObjectKey,
            Content = new InventoryPhotoContent { OriginalBytes = photo.Content!.OriginalBytes },
        })
        : photos.Select(photo => new InventoryPhoto
        {
            Id = photo.Id,
            OrganizationId = photo.OrganizationId,
            ContentType = photo.ContentType,
            ThumbnailObjectKey = photo.ThumbnailObjectKey,
            Content = new InventoryPhotoContent { ThumbnailBytes = photo.Content!.ThumbnailBytes },
        });
}
