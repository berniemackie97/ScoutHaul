using Microsoft.EntityFrameworkCore;
using HaulScout.Application.Inventory;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Channels;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

/// <summary>A photo's images share its row but not its reads. Nothing here needs a server: only SQL is generated.</summary>
public sealed class InventoryPhotoContentModelTests
{
    private static HaulScoutDbContext NewContext() =>
        new(new DbContextOptionsBuilder<HaulScoutDbContext>().UseNpgsql("Host=unused").Options);

    [Fact]
    public void The_model_and_the_migrations_agree()
    {
        using HaulScoutDbContext db = NewContext();
        Assert.False(db.Database.HasPendingModelChanges());
    }

    [Fact]
    public void Reading_photos_leaves_their_images_out()
    {
        using HaulScoutDbContext db = NewContext();

        Assert.DoesNotContain("Bytes\"", db.InventoryPhotos.ToQueryString());
        Assert.DoesNotContain("Bytes\"", db.InventoryItems.Include(item => item.Photos).ToQueryString());
        Assert.Contains("\"OriginalBytes\"", db.InventoryPhotos.Include(photo => photo.Content).ToQueryString());
    }

    [Fact]
    public void Serving_one_image_reads_only_that_image()
    {
        using HaulScoutDbContext db = NewContext();

        string thumbnail = db.InventoryPhotos.SelectImage(fullSize: false).ToQueryString();

        Assert.Contains("\"ThumbnailBytes\"", thumbnail);
        Assert.DoesNotContain("\"OriginalBytes\"", thumbnail);
    }
}

/// <summary>The same split against Postgres, where the photo and its images really are one row.</summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Integration")]
public sealed class InventoryPhotoContentTests(PostgresFixture postgres)
{
    private async Task<(Guid Org, Guid ItemId, Guid PhotoId)> SeedAsync()
    {
        (HaulScoutDbContext db, Guid org, Guid _) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext scope = db;
        InventoryPhoto photo = new() { ContentType = "image/png", Content = new() { OriginalBytes = [1, 2, 3], ThumbnailBytes = [4] } };
        InventoryItem item = new() { Title = "Lamp", Photos = { photo } };
        db.InventoryItems.Add(item);
        await db.SaveChangesAsync();
        return (org, item.Id, photo.Id);
    }

    private async Task<InventoryPhoto?> ReadAsync(Guid org, Guid photoId)
    {
        await using HaulScoutDbContext db = postgres.NewContext(org);
        return await db.InventoryPhotos.AsNoTracking().Include(photo => photo.Content).SingleOrDefaultAsync(photo => photo.Id == photoId);
    }

    [Fact]
    public async Task Editing_a_photo_read_without_its_images_keeps_them()
    {
        (Guid org, Guid itemId, Guid photoId) = await SeedAsync();
        await using (HaulScoutDbContext db = postgres.NewContext(org))
        {
            InventoryItem item = (await new EfInventoryPhotoStore(db).FindItemWithPhotosAsync(org, itemId, CancellationToken.None))!;
            InventoryPhoto photo = Assert.Single(item.Photos);
            Assert.Null(photo.Content);
            photo.IsHero = true;
            await db.SaveChangesAsync();
        }

        InventoryPhoto saved = (await ReadAsync(org, photoId))!;
        Assert.True(saved.IsHero);
        Assert.Equal([1, 2, 3], saved.Content!.OriginalBytes!);
        Assert.Equal([4], saved.Content.ThumbnailBytes!);
    }

    [Fact]
    public async Task Removing_a_photo_read_without_its_images_removes_the_row()
    {
        (Guid org, Guid itemId, Guid photoId) = await SeedAsync();
        await using (HaulScoutDbContext db = postgres.NewContext(org))
        {
            EfInventoryPhotoStore store = new(db);
            InventoryItem item = (await store.FindItemWithPhotosAsync(org, itemId, CancellationToken.None))!;
            store.Remove(Assert.Single(item.Photos));
            await store.SaveChangesAsync(CancellationToken.None);
        }

        Assert.Null(await ReadAsync(org, photoId));
    }

    [Fact]
    public async Task Replacing_only_the_images_changes_the_version_browsers_compare()
    {
        (Guid org, Guid _, Guid photoId) = await SeedAsync();
        DateTimeOffset before = (await ReadAsync(org, photoId))!.UpdatedAt;
        await using (HaulScoutDbContext db = postgres.NewContext(org))
        {
            InventoryPhoto photo = await db.InventoryPhotos.Include(entry => entry.Content).SingleAsync(entry => entry.Id == photoId);
            await new DatabaseInventoryPhotoBlobStore().StoreAsync(
                photo, new ProcessedPhoto([9, 9, 9], [8], photo.ContentType, null, 3, 1, 1, 1), CancellationToken.None);
            await db.SaveChangesAsync();
        }

        InventoryPhoto saved = (await ReadAsync(org, photoId))!;
        Assert.Equal([9, 9, 9], saved.Content!.OriginalBytes!);
        Assert.True(saved.UpdatedAt > before);
    }

    [Fact]
    public async Task Moving_an_image_out_empties_its_columns()
    {
        (Guid org, Guid _, Guid photoId) = await SeedAsync();
        await using (HaulScoutDbContext db = postgres.NewContext(org))
        {
            EfInventoryPhotoBackfillStore store = new(db);
            int held = await store.CountHeldInDatabaseAsync(CancellationToken.None);
            // Other tests' photos are in this list too; only this one is changed.
            InventoryPhoto photo = Assert.Single(
                await store.ListHeldInDatabaseAsync(held, CancellationToken.None), entry => entry.Id == photoId);
            Assert.Equal([1, 2, 3], photo.Content!.OriginalBytes!);
            photo.Content.OriginalBytes = null;
            photo.Content.ThumbnailBytes = null;
            photo.OriginalObjectKey = "original";
            photo.ThumbnailObjectKey = "thumbnail";
            await store.SaveChangesAsync(CancellationToken.None);
            Assert.DoesNotContain(await store.ListHeldInDatabaseAsync(held, CancellationToken.None), entry => entry.Id == photoId);
        }

        InventoryPhoto saved = (await ReadAsync(org, photoId))!;
        Assert.Null(saved.Content!.OriginalBytes);
        Assert.Null(saved.Content.ThumbnailBytes);
        Assert.Equal("original", saved.OriginalObjectKey);
    }

    [Fact]
    public async Task A_browser_posting_a_listing_gets_the_original()
    {
        (Guid org, Guid itemId, Guid photoId) = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(org);

        InventoryPhoto photo = (await new EfChannelCoverageStore(db).FindPhotoAsync(org, itemId, photoId, CancellationToken.None))!;

        PhotoBytes image = (await new DatabaseInventoryPhotoBlobStore().ReadOriginalAsync(photo, CancellationToken.None))!;
        Assert.Equal([1, 2, 3], image.Bytes);
        Assert.Equal("image/png", image.ContentType);
    }
}
