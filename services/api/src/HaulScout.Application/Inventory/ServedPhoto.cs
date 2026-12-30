using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

/// <summary>A photo the caller may see: its version tag, and its bytes on demand.</summary>
public sealed record ServedPhoto(string Tag, Func<CancellationToken, Task<PhotoBytes?>> ReadAsync);

/// <summary>
/// Which copy of a photo is current, without the photo. Enough to tell a browser that the copy it holds is still
/// good, so the image is only loaded for a browser that needs it.
/// </summary>
public sealed record PhotoVersion(Guid Id, DateTimeOffset UpdatedAt)
{
    /// <summary>The two sizes are different images, so they carry different tags.</summary>
    public ServedPhoto Serve(
        IInventoryPhotoBlobStore blobs,
        bool fullSize,
        Func<CancellationToken, Task<InventoryPhoto?>> loadAsync) => new(
        $"{Id:N}-{UpdatedAt.UtcTicks:x}-{(fullSize ? "f" : "t")}",
        async token => await loadAsync(token) is not InventoryPhoto photo
            ? null
            : fullSize
                ? await blobs.ReadOriginalAsync(photo, token)
                : await blobs.ReadThumbnailAsync(photo, token));
}
