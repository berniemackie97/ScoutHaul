using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Controllers;
using HaulScout.Api.Services;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Storefront;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;
using HaulScout.Infrastructure.Storefront;

using HaulScout.Infrastructure.Inventory;

namespace HaulScout.Tests;

public class StorefrontCatalogTests
{
    private static StorefrontController NewController(HaulScoutDbContext db, ITenantContext tenant, Guid? storeHeader)
    {
        StorefrontController controller = new(
            new StorefrontStoreResolver(new EfStoreDirectory(db), tenant),
            new StorefrontCatalogService(new EfStorefrontCatalogStore(db), new DatabaseInventoryPhotoBlobStore()));
        DefaultHttpContext httpContext = new();
        if (storeHeader is Guid id)
        {
            httpContext.Request.Headers["X-HaulScout-Store"] = id.ToString();
        }

        controller.ControllerContext = new ControllerContext { HttpContext = httpContext };
        return controller;
    }

    [Fact]
    public async Task Browse_returns_only_shoppable_listings_for_the_resolved_store()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(Browse_returns_only_shoppable_listings_for_the_resolved_store))
            .Options;

        TenantContext seedTenant = new();
        seedTenant.SetOrganization(org);
        await using (HaulScoutDbContext seed = new(options, seedTenant))
        {
            seed.Organizations.Add(new Organization { Id = org, Name = "Overhaul Trading" });
            // Sellable: listed + priced.
            seed.InventoryItems.Add(new InventoryItem { Title = "Listed item", Status = InventoryStatus.Listed, Quantity = 1, EstimatedSalePrice = 25m, Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1], ThumbnailBytes = [1] } } } });
            // Sellable: listed + priced even at Quantity 0 (operators use 0 for single, untracked items).
            seed.InventoryItems.Add(new InventoryItem { Title = "Listed single", Status = InventoryStatus.Listed, Quantity = 0, EstimatedSalePrice = 30m, Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1], ThumbnailBytes = [1] } } } });
            // Not sellable: still a draft.
            seed.InventoryItems.Add(new InventoryItem { Title = "Draft item", Status = InventoryStatus.Draft, Quantity = 1, EstimatedSalePrice = 20m });
            // Not sellable: listed but unpriced.
            seed.InventoryItems.Add(new InventoryItem { Title = "Unpriced", Status = InventoryStatus.Listed, Quantity = 1 });
            // Not sellable: quarantined authenticity or customer-owned repair work.
            seed.InventoryItems.Add(new InventoryItem { Title = "Counterfeit", Status = InventoryStatus.Listed, EstimatedSalePrice = 100m, AuthenticityStatus = InventoryAuthenticityStatus.Counterfeit });
            seed.InventoryItems.Add(new InventoryItem { Title = "Customer repair", Status = InventoryStatus.Listed, EstimatedSalePrice = 100m, OwnershipType = InventoryOwnershipType.CustomerRepair });
            await seed.SaveChangesAsync();
        }

        // Read context shares ONE tenant instance with the controller (as in request DI scope);
        // the controller resolves the store from the header and sets it.
        TenantContext tenant = new();
        await using HaulScoutDbContext db = new(options, tenant);
        StorefrontController controller = NewController(db, tenant, org);

        ActionResult<StorefrontPageDto<StorefrontListingDto>> result = await controller.Browse(category: null, search: null, page: 1, pageSize: 24);

        Assert.Null(result.Result);
        StorefrontPageDto<StorefrontListingDto>? page = result.Value!;
        Assert.Equal(2, page.Total);
        Assert.Contains(page.Items, x => x.Title == "Listed item");
        Assert.Contains(page.Items, x => x.Title == "Listed single");
        Assert.All(page.Items, x => Assert.True(x.ListPrice > 0));
    }

    [Fact]
    public async Task Detail_exposes_safe_structured_specs_without_private_identifiers()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(Detail_exposes_safe_structured_specs_without_private_identifiers))
            .Options;
        TenantContext seedTenant = new();
        seedTenant.SetOrganization(org);
        await using (HaulScoutDbContext seed = new(options, seedTenant))
        {
            seed.Organizations.Add(new Organization { Id = org, Name = "Overhaul Trading" });
            seed.InventoryItems.Add(new InventoryItem
            {
                Title = "Nintendo Switch OLED",
                Status = InventoryStatus.Listed,
                EstimatedSalePrice = 250m,
                Brand = "Nintendo",
                Model = "Switch OLED",
                Colors = ["White"],
                FunctionalStatus = InventoryFunctionalStatus.FullyFunctional,
                CompletenessStatus = InventoryCompletenessStatus.Complete,
                PackagingStatus = InventoryPackagingStatus.OriginalExcellent,
                SerialNumber = "PRIVATE-SERIAL",
                Weight = 3.2m,
                WeightUnit = WeightUnit.Pounds,
                Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1], ThumbnailBytes = [1] } } },
            });
            await seed.SaveChangesAsync();
        }

        TenantContext tenant = new();
        await using HaulScoutDbContext db = new(options, tenant);
        StorefrontController controller = NewController(db, tenant, org);
        ActionResult<StorefrontPageDto<StorefrontListingDto>> browse = await controller.Browse(category: null, search: null, page: 1, pageSize: 24);
        ActionResult<StorefrontListingDetailDto> detail = await controller.Detail(browse.Value!.Items.Single().Slug, CancellationToken.None);

        Assert.Equal("Switch OLED", detail.Value!.Model);
        Assert.Equal(InventoryFunctionalStatus.FullyFunctional, detail.Value.FunctionalStatus);
        Assert.Equal(InventoryCompletenessStatus.Complete, detail.Value.CompletenessStatus);
        Assert.Equal(3.2m, detail.Value.Weight);
        // The admin links to the listing at the address the storefront serves it at.
        StoreListing record = await db.StoreListings.IgnoreQueryFilters().SingleAsync();
        Assert.Equal($"/products/{browse.Value!.Items.Single().Slug}", record.ToDto().PublicPath);
    }

    [Fact]
    public async Task PublicPhotoRouteServesListedItemsButNotPrivateInventory()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(PublicPhotoRouteServesListedItemsButNotPrivateInventory))
            .Options;
        Guid publicId;
        Guid privateId;
        TenantContext seedTenant = new();
        seedTenant.SetOrganization(org);
        await using (HaulScoutDbContext seed = new(options, seedTenant))
        {
            seed.Organizations.Add(new Organization { Id = org, Name = "Store", StoreDomain = "shop.example.com" });
            InventoryItem listed = new()
            {
                Title = "Published",
                Status = InventoryStatus.Listed,
                Quantity = 1,
                EstimatedSalePrice = 20m,
                Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1, 2], ThumbnailBytes = [3, 4] } } }
            };
            InventoryItem draft = new()
            {
                Title = "Private",
                Status = InventoryStatus.Draft,
                Quantity = 1,
                Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [5], ThumbnailBytes = [6] } } }
            };
            seed.InventoryItems.AddRange(listed, draft);
            await seed.SaveChangesAsync();
            publicId = listed.Photos.Single().Id;
            privateId = draft.Photos.Single().Id;
        }

        TenantContext anonymous = new();
        await using HaulScoutDbContext db = new(options, anonymous);
        StorefrontController controller = NewController(db, anonymous, null);
        Assert.IsType<FileContentResult>(await controller.Photo(publicId, null, CancellationToken.None));
        ObjectResult hidden = Assert.IsType<ObjectResult>(await controller.Photo(privateId, null, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, hidden.StatusCode);
    }

    [Fact]
    public async Task PublicPhoto_revalidates_without_resending_and_stops_once_the_listing_is_revoked()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(PublicPhoto_revalidates_without_resending_and_stops_once_the_listing_is_revoked))
            .Options;
        TenantContext seedTenant = new();
        seedTenant.SetOrganization(org);
        InventoryItem listed = new()
        {
            Title = "Published",
            Status = InventoryStatus.Listed,
            Quantity = 1,
            EstimatedSalePrice = 20m,
            Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1, 2], ThumbnailBytes = [3, 4] } } }
        };
        await using (HaulScoutDbContext seed = new(options, seedTenant))
        {
            seed.Organizations.Add(new Organization { Id = org, Name = "Store", StoreDomain = "shop.example.com" });
            seed.InventoryItems.Add(listed);
            await seed.SaveChangesAsync();
        }

        Guid photoId = listed.Photos.Single().Id;
        TenantContext anonymous = new();
        await using HaulScoutDbContext db = new(options, anonymous);

        StorefrontController first = NewController(db, anonymous, null);
        Assert.IsType<FileContentResult>(await first.Photo(photoId, null, CancellationToken.None));
        string etag = first.Response.Headers.ETag.ToString();
        Assert.False(string.IsNullOrEmpty(etag));
        Assert.Equal("public, no-cache", first.Response.Headers.CacheControl.ToString());

        StorefrontController again = NewController(db, anonymous, null);
        again.Request.Headers.IfNoneMatch = etag;
        StatusCodeResult notModified = Assert.IsType<StatusCodeResult>(await again.Photo(photoId, null, CancellationToken.None));
        Assert.Equal(StatusCodes.Status304NotModified, notModified.StatusCode);

        // The full-size image is a different representation and must not match the thumbnail's tag.
        StorefrontController full = NewController(db, anonymous, null);
        full.Request.Headers.IfNoneMatch = etag;
        Assert.IsType<FileContentResult>(await full.Photo(photoId, "full", CancellationToken.None));

        StoreListing listing = await db.StoreListings.IgnoreQueryFilters().SingleAsync();
        listing.Status = StoreListingStatus.Archived;
        await db.SaveChangesAsync();

        StorefrontController revoked = NewController(db, anonymous, null);
        revoked.Request.Headers.IfNoneMatch = etag;
        ObjectResult hidden = Assert.IsType<ObjectResult>(await revoked.Photo(photoId, null, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, hidden.StatusCode);
    }

    [Fact]
    public async Task Browse_rejects_an_unknown_store()
    {
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(Browse_rejects_an_unknown_store))
            .Options;

        TenantContext tenant = new();
        await using HaulScoutDbContext db = new(options, tenant);
        StorefrontController controller = NewController(db, tenant, Guid.NewGuid()); // header points at a store that doesn't exist

        ActionResult<StorefrontPageDto<StorefrontListingDto>> result = await controller.Browse(category: null, search: null, page: 1, pageSize: 24);

        ProblemAssert.Invalid(result.Result);
    }

    [Fact]
    public async Task Browse_filters_sorts_and_pages_in_one_stable_order()
    {
        Guid org = Guid.NewGuid();
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(nameof(Browse_filters_sorts_and_pages_in_one_stable_order))
            .Options;
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        await using HaulScoutDbContext db = new(options, tenant);
        db.Organizations.Add(new Organization { Id = org, Name = "Overhaul Trading" });
        DateTimeOffset day = new(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);
        foreach ((string title, decimal price, string category) in new[] { ("Lamp", 30m, "Home"), ("Mug", 10m, "Home"), ("Coat", 90m, "Clothing"), ("Plate", 10m, "Home") })
        {
            db.InventoryItems.Add(new InventoryItem
            {
                Title = title,
                Category = category,
                Status = InventoryStatus.Listed,
                EstimatedSalePrice = price,
                Photos = { new InventoryPhoto { ContentType = "image/jpeg", Content = new() { OriginalBytes = [1], ThumbnailBytes = [1] } } },
            });
        }

        await db.SaveChangesAsync();
        foreach (StoreListing listing in await db.StoreListings.ToListAsync())
        {
            listing.IsFeatured = listing.Title == "Coat";
            listing.PublishedAt = day.AddDays(listing.Title == "Lamp" ? 5 : 0);
        }

        await db.SaveChangesAsync();
        StorefrontController controller = NewController(db, tenant, org);
        async Task<string[]> TitlesAsync(string? sort = null, decimal? maxPrice = null, bool? featured = null) =>
            [.. (await controller.Browse(null, null, maxPrice: maxPrice, featured: featured, sort: sort)).Value!.Items.Select(item => item.Title)];

        Assert.Equal(["Coat", "Lamp"], (await TitlesAsync()).Take(2));
        Assert.Equal(await TitlesAsync(), await TitlesAsync("not-a-sort"));
        Assert.Equal("Lamp", (await TitlesAsync("newest"))[0]);
        Assert.Equal(["Lamp", "Coat"], (await TitlesAsync("price_asc")).Skip(2));
        Assert.Equal(["Coat", "Lamp"], (await TitlesAsync("price_desc")).Take(2));
        Assert.Equal(["Coat"], await TitlesAsync(featured: true));
        Assert.Equal(3, (await TitlesAsync(maxPrice: 30m)).Length);

        // Mug and Plate cost the same; one to a page, each still appears exactly once.
        List<Guid> paged = [];
        for (int page = 1; page <= 4; page++)
        {
            paged.Add(Assert.Single((await controller.Browse(null, null, page: page, pageSize: 1, sort: "price_asc")).Value!.Items).Id);
        }

        Assert.Equal(4, paged.Distinct().Count());

        OkObjectResult categories = Assert.IsType<OkObjectResult>((await controller.Categories(CancellationToken.None)).Result);
        Assert.Equal(
            [("Home", 3), ("Clothing", 1)],
            Assert.IsAssignableFrom<IReadOnlyList<StoreCategoryDto>>(categories.Value).Select(entry => (entry.Name, entry.ItemCount!.Value)));
    }
}
