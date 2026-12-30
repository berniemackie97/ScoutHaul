using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using HaulScout.Api.Controllers;
using HaulScout.Application.Common;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

public sealed class InventoryPhotoServingTests
{
    [Fact]
    public void InventoryPhotoEndpointsRequireAuthorization()
    {
        foreach (string name in new[] { nameof(InventoryController.GetPhotoThumbnail), nameof(InventoryController.GetPhotoOriginal) })
        {
            var method = typeof(InventoryController).GetMethod(name)!;
            Assert.Empty(method.GetCustomAttributes(typeof(AllowAnonymousAttribute), inherit: true));
        }
    }

    [Fact]
    public async Task InventoryPhotoIsAvailableOnlyWithinItsOrganization()
    {
        Guid owner = Guid.NewGuid();
        Guid other = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(InventoryPhotoIsAvailableOnlyWithinItsOrganization)).Options;
        Guid itemId;
        Guid photoId;
        TenantContext seedTenant = new();
        seedTenant.SetOrganization(owner);
        await using (HaulScoutDbContext seed = new(options, seedTenant))
        {
            InventoryItem item = new() { OrganizationId = owner, Title = "Private item" };
            InventoryPhoto photo = new()
            {
                OrganizationId = owner,
                InventoryItemId = item.Id,
                ContentType = "image/jpeg",
                Content = new() { OriginalBytes = [1, 2, 3], ThumbnailBytes = [4, 5, 6] },
            };
            seed.InventoryItems.Add(item);
            seed.InventoryPhotos.Add(photo);
            await seed.SaveChangesAsync();
            itemId = item.Id;
            photoId = photo.Id;
        }

        TenantContext ownerTenant = new();
        ownerTenant.SetOrganization(owner);
        await using HaulScoutDbContext ownerDb = new(options, ownerTenant);
        var ownerPhotos = Workflow(ownerDb, owner, new DatabaseInventoryPhotoBlobStore());
        Assert.Equal(new byte[] { 4, 5, 6 }, await ReadAsync(ownerPhotos, itemId, photoId, fullSize: false));
        Assert.Equal(new byte[] { 1, 2, 3 }, await ReadAsync(ownerPhotos, itemId, photoId, fullSize: true));

        TenantContext foreignTenant = new();
        foreignTenant.SetOrganization(other);
        await using HaulScoutDbContext foreignDb = new(options, foreignTenant);
        var foreignPhotos = Workflow(foreignDb, other, new DatabaseInventoryPhotoBlobStore());
        Assert.Null(await foreignPhotos.FindImageAsync(itemId, photoId, fullSize: false, CancellationToken.None));
        Assert.Null(await foreignPhotos.FindImageAsync(itemId, photoId, fullSize: true, CancellationToken.None));
    }

    [Fact]
    public async Task ScopedPhotoStoredInObjectStorageIsServedToItsOwner()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(ScopedPhotoStoredInObjectStorageIsServedToItsOwner)).Options;
        Guid itemId;
        Guid photoId;
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        await using (HaulScoutDbContext seed = new(options, tenant))
        {
            InventoryItem item = new() { OrganizationId = org, Title = "Object photo" };
            InventoryPhoto photo = new()
            {
                OrganizationId = org,
                InventoryItemId = item.Id,
                ContentType = "image/webp",
                OriginalObjectKey = "org/photo/original.webp",
                ThumbnailObjectKey = "org/photo/thumbnail.jpg",
            };
            seed.InventoryItems.Add(item);
            seed.InventoryPhotos.Add(photo);
            await seed.SaveChangesAsync();
            itemId = item.Id;
            photoId = photo.Id;
        }

        FakePhotoObjects objects = new();
        await objects.PutAsync("org/photo/original.webp", [7, 7, 7], "image/webp", CancellationToken.None);
        await objects.PutAsync("org/photo/thumbnail.jpg", [8, 8], "image/jpeg", CancellationToken.None);
        await using HaulScoutDbContext db = new(options, tenant);
        var blobs = new ObjectStoreInventoryPhotoBlobStore(objects,
            Options.Create(new PhotoObjectStorageOptions { Bucket = "photos" }),
            NullLogger<ObjectStoreInventoryPhotoBlobStore>.Instance);
        var photos = Workflow(db, org, blobs);
        Assert.Equal(new byte[] { 8, 8 }, await ReadAsync(photos, itemId, photoId, fullSize: false));
        Assert.Equal(new byte[] { 7, 7, 7 }, await ReadAsync(photos, itemId, photoId, fullSize: true));
    }

    [Fact]
    public async Task A_browser_holding_the_current_copy_gets_a_304_without_the_image_being_read()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(A_browser_holding_the_current_copy_gets_a_304_without_the_image_being_read)).Options;
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        await using HaulScoutDbContext db = new(options, tenant);
        InventoryItem item = new() { OrganizationId = org, Title = "Lamp" };
        InventoryPhoto photo = new()
        {
            OrganizationId = org,
            InventoryItemId = item.Id,
            ContentType = "image/png",
            Content = new() { OriginalBytes = [1, 2, 3], ThumbnailBytes = [4, 5, 6] },
        };
        db.AddRange(item, photo);
        await db.SaveChangesAsync();
        CountingBlobs blobs = new();

        InventoryController first = Controller(db, org, blobs);
        FileContentResult sent = Assert.IsType<FileContentResult>(await first.GetPhotoThumbnail(item.Id, photo.Id, CancellationToken.None));
        Assert.Equal([4, 5, 6], sent.FileContents);
        Assert.Equal("private, no-cache", first.Response.Headers.CacheControl.ToString());
        string etag = first.Response.Headers.ETag.ToString();

        InventoryController again = Controller(db, org, blobs);
        again.Request.Headers.IfNoneMatch = etag;
        StatusCodeResult unchanged = Assert.IsType<StatusCodeResult>(await again.GetPhotoThumbnail(item.Id, photo.Id, CancellationToken.None));
        Assert.Equal(StatusCodes.Status304NotModified, unchanged.StatusCode);
        Assert.Equal(1, blobs.Reads);

        // The original is another image, and another organization is refused even with a tag that matches.
        InventoryController original = Controller(db, org, blobs);
        original.Request.Headers.IfNoneMatch = etag;
        Assert.IsType<FileContentResult>(await original.GetPhotoOriginal(item.Id, photo.Id, CancellationToken.None));

        InventoryController foreign = Controller(db, Guid.NewGuid(), blobs);
        foreign.Request.Headers.IfNoneMatch = etag;
        ObjectResult hidden = Assert.IsType<ObjectResult>(await foreign.GetPhotoThumbnail(item.Id, photo.Id, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, hidden.StatusCode);
    }

    private static InventoryController Controller(HaulScoutDbContext db, Guid org, IInventoryPhotoBlobStore blobs) =>
        new(null!, null!, null!, null!, null!, Workflow(db, org, blobs), null!, null!, null!, null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

    private static async Task<byte[]?> ReadAsync(InventoryPhotoWorkflowService photos, Guid itemId, Guid photoId, bool fullSize)
    {
        ServedPhoto? found = await photos.FindImageAsync(itemId, photoId, fullSize, CancellationToken.None);
        return found is null ? null : (await found.ReadAsync(CancellationToken.None))?.Bytes;
    }

    private sealed class CountingBlobs : IInventoryPhotoBlobStore
    {
        private readonly DatabaseInventoryPhotoBlobStore inner = new();

        public int Reads { get; private set; }

        public Task StoreAsync(InventoryPhoto photo, ProcessedPhoto processed, CancellationToken cancellationToken) =>
            inner.StoreAsync(photo, processed, cancellationToken);

        public Task<PhotoBytes?> ReadOriginalAsync(InventoryPhoto photo, CancellationToken cancellationToken)
        {
            Reads++;
            return inner.ReadOriginalAsync(photo, cancellationToken);
        }

        public Task<PhotoBytes?> ReadThumbnailAsync(InventoryPhoto photo, CancellationToken cancellationToken)
        {
            Reads++;
            return inner.ReadThumbnailAsync(photo, cancellationToken);
        }

        public Task ForgetAsync(InventoryPhoto photo, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private static InventoryPhotoWorkflowService Workflow(HaulScoutDbContext db, Guid org, IInventoryPhotoBlobStore blobs) =>
        new(new EfInventoryPhotoStore(db), new KnownUser(org), null!, blobs, null!);

    private sealed class KnownUser(Guid organizationId) : ICurrentUserContext
    {
        public Guid OrganizationId => organizationId;
        public Guid? ActiveOrganizationId => organizationId;
        public Guid UserId => Guid.Empty;
        public Task ResolveAsync() => Task.CompletedTask;
    }
}
