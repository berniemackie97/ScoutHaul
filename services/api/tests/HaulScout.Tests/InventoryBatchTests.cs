using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Controllers;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

/// <summary>Reading a known set of items in one request instead of one request each.</summary>
public sealed class InventoryBatchTests
{
    private sealed class StubCurrentUser(Guid organizationId) : ICurrentUserContext
    {
        public Guid OrganizationId => organizationId;
        public Guid? ActiveOrganizationId => organizationId;
        public Guid UserId => Guid.Empty;
        public Task ResolveAsync() => Task.CompletedTask;
    }

    private static HaulScoutDbContext NewDatabase(Guid org, string name)
    {
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        return new HaulScoutDbContext(new DbContextOptionsBuilder<HaulScoutDbContext>().UseInMemoryDatabase(name).Options, tenant);
    }

    private static InventoryController Controller(HaulScoutDbContext db, Guid org) =>
        new(null!, null!, null!, null!, new InventoryQueryService(new EfInventoryStore(db), new StubCurrentUser(org)), null!, null!, null!, null!, null!);

    private static async Task<InventoryItem[]> SeedAsync(HaulScoutDbContext db, Guid org, int count)
    {
        InventoryItem[] items = [.. Enumerable.Range(0, count).Select(index => new InventoryItem { OrganizationId = org, Title = $"Lamp {index}" })];
        db.InventoryItems.AddRange(items);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return items;
    }

    private static async Task<IReadOnlyList<InventoryItemDto>> ReadAsync(InventoryController controller, params Guid[] ids) =>
        (await controller.GetBatch(new BatchInventoryRequest(ids), CancellationToken.None)).Value!;

    [Fact]
    public async Task Items_come_back_once_each_in_the_order_asked_without_the_unknown_ones()
    {
        Guid org = Guid.NewGuid();
        await using HaulScoutDbContext db = NewDatabase(org, Guid.NewGuid().ToString());
        InventoryItem[] items = await SeedAsync(db, org, 3);

        IReadOnlyList<InventoryItemDto> found = await ReadAsync(
            Controller(db, org), items[2].Id, Guid.NewGuid(), items[0].Id, items[2].Id);

        Assert.Equal([items[2].Id, items[0].Id], found.Select(item => item.Id));
        Assert.Empty(db.ChangeTracker.Entries());
    }

    [Fact]
    public async Task An_item_reads_the_same_as_on_its_own()
    {
        Guid org = Guid.NewGuid();
        await using HaulScoutDbContext db = NewDatabase(org, Guid.NewGuid().ToString());
        InventoryItem part = new() { OrganizationId = org, Title = "Shade, renamed since" };
        InventoryItem bundle = new()
        {
            OrganizationId = org,
            Title = "Lamp set",
            IsBundle = true,
            Photos = { new InventoryPhoto { ContentType = "image/jpeg", IsHero = true } },
            BundleComponents = { new InventoryBundleComponent { OrganizationId = org, ComponentInventoryItemId = part.Id, TitleSnapshot = "Shade" } },
        };
        AcquisitionLot lot = new() { OrganizationId = org, Name = "Estate sale", PurchaseSubtotal = 10m };
        lot.Items.Add(new AcquisitionLotItem { OrganizationId = org, InventoryItemId = bundle.Id, AllocatedCost = 10m });
        db.AddRange(part, bundle, lot);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        InventoryController controller = Controller(db, org);

        InventoryItemDto together = Assert.Single(await ReadAsync(controller, bundle.Id));

        Assert.Equivalent((await controller.Get(bundle.Id, CancellationToken.None)).Value, together, strict: true);
        Assert.Equal("Shade, renamed since", Assert.Single(together.BundleComponents).ComponentTitle);
        Assert.Single(together.Photos);
    }

    [Fact]
    public async Task A_hundred_different_items_is_the_most()
    {
        Guid org = Guid.NewGuid();
        await using HaulScoutDbContext db = NewDatabase(org, Guid.NewGuid().ToString());
        Guid[] ids = [.. (await SeedAsync(db, org, 100)).Select(item => item.Id)];
        InventoryController controller = Controller(db, org);

        // Repeats do not count towards the limit.
        Assert.Equal(100, (await ReadAsync(controller, [.. ids, .. ids])).Count);
        ProblemDetails refused = ProblemAssert.Invalid(
            await controller.GetBatch(new BatchInventoryRequest([.. ids, Guid.NewGuid()]), CancellationToken.None), "validation_failed");
        Assert.Equal("Ask for at most 100 items at a time.", refused.Detail);
    }

    [Fact]
    public async Task Asking_for_nothing_answers_with_nothing()
    {
        Guid org = Guid.NewGuid();
        await using HaulScoutDbContext db = NewDatabase(org, Guid.NewGuid().ToString());

        Assert.Empty(await ReadAsync(Controller(db, org)));
        Assert.Empty((await Controller(db, org).GetBatch(new BatchInventoryRequest(null!), CancellationToken.None)).Value!);
    }

    [Fact]
    public async Task Another_organization_s_items_are_left_out()
    {
        Guid org = Guid.NewGuid();
        Guid other = Guid.NewGuid();
        string database = Guid.NewGuid().ToString();
        await using HaulScoutDbContext db = NewDatabase(org, database);
        await using HaulScoutDbContext otherDb = NewDatabase(other, database);
        InventoryItem ours = (await SeedAsync(db, org, 1))[0];
        InventoryItem theirs = (await SeedAsync(otherDb, other, 1))[0];

        Assert.Equal(ours.Id, Assert.Single(await ReadAsync(Controller(db, org), ours.Id, theirs.Id)).Id);
    }
}
