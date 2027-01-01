using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using HaulScout.Application.Channels;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Organizations;
using HaulScout.Application.Security;
using HaulScout.Application.Sync.Agents;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Channels;
using HaulScout.Infrastructure.Persistence;
using HaulScout.Infrastructure.Sync;

namespace HaulScout.Tests;

/// <summary>Items on sale in one place and not another, and the approved changes that close the gap.</summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Integration")]
public sealed class ChannelCoverageTests(PostgresFixture postgres)
{
    private static readonly DateTimeOffset Now = new(2026, 12, 3, 15, 0, 0, TimeSpan.Zero);

    private sealed class User(Guid org, Guid user) : ICurrentUserContext
    {
        public Guid OrganizationId => org;
        public Guid? ActiveOrganizationId => org;
        public Guid UserId => user;
        public Task ResolveAsync() => Task.CompletedTask;
    }

    private sealed class Access(bool allowed) : IOrganizationAuthorizer
    {
        public Task RequirePermission(Guid organizationId, string permission, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<bool> HasPermission(Guid organizationId, string permission, CancellationToken cancellationToken) => Task.FromResult(allowed);
        public Task<IReadOnlyList<string>> ListPermissions(Guid organizationId, CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>([]);
        public Task RequireOwner(Guid organizationId, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private sealed class AgentContext(Guid id) : ISyncAgentContext
    {
        public Guid AgentId => id;
        public bool UsedPreviousToken => false;
    }

    private sealed class Blobs : IInventoryPhotoBlobStore
    {
        public Task StoreAsync(InventoryPhoto photo, ProcessedPhoto processed, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<PhotoBytes?> ReadOriginalAsync(InventoryPhoto photo, CancellationToken cancellationToken) => Task.FromResult<PhotoBytes?>(new PhotoBytes([1], "image/jpeg"));
        public Task<PhotoBytes?> ReadThumbnailAsync(InventoryPhoto photo, CancellationToken cancellationToken) => Task.FromResult<PhotoBytes?>(null);
        public Task ForgetAsync(InventoryPhoto photo, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private sealed record World(Guid Org, Guid User, Guid Item, Guid Photo, ChannelAccount Ebay, ChannelAccount Poshmark, ChannelAccount Mercari);

    private async Task<World> SeedAsync()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        ChannelAccount Account(string channel, bool native = false) => new()
        {
            OrganizationId = org,
            Channel = channel,
            DisplayName = $"{channel} shop",
            IsNativelySynced = native,
            BoundUsername = native ? null : "overhaul",
        };
        ChannelAccount ebay = Account("eBay"), poshmark = Account("Poshmark"), mercari = Account("Mercari");
        InventoryItem item = NewItem(org, "Carhartt Detroit Jacket");
        InventoryPhoto photo = new() { OrganizationId = org, InventoryItemId = item.Id, ContentType = "image/jpeg", IsHero = true };
        db.AddRange(ebay, poshmark, mercari, Account("Storefront", native: true), item, photo);
        db.ChannelListings.Add(new ChannelListing { OrganizationId = org, InventoryItemId = item.Id, ChannelAccountId = ebay.Id, Status = ChannelListingStatus.Active });
        await db.SaveChangesAsync();
        return new World(org, user, item.Id, photo.Id, ebay, poshmark, mercari);
    }

    private static InventoryItem NewItem(Guid org, string title) => new()
    {
        OrganizationId = org,
        Title = title,
        Status = InventoryStatus.Listed,
        EstimatedSalePrice = 80m,
        AuthenticityStatus = InventoryAuthenticityStatus.NotAssessed,
    };

    private static ChannelCoverageService Coverage(HaulScoutDbContext db, World world)
    {
        EfChannelCoverageStore store = new(db);
        return new(store, new ListingRecorder(store), new User(world.Org, world.User), new FakeTimeProvider(Now));
    }

    private static ListingTaskService Tasks(HaulScoutDbContext db, World world) =>
        new(new EfChannelCoverageStore(db), new User(world.Org, world.User), new FakeTimeProvider(Now));

    private static ListingTaskAgentService Agent(HaulScoutDbContext db, World world, Guid agent, bool allowed = true, DateTimeOffset? at = null)
    {
        EfChannelCoverageStore store = new(db);
        return new(store, new ListingRecorder(store), new Blobs(), new EfSyncAgentStore(db), new AgentContext(agent), new User(world.Org, world.User),
            new Access(allowed), new FakeTimeProvider(at ?? Now), Options.Create(new SyncAgentOptions()));
    }

    private async Task<ListingTaskDto> ApproveAsync(World world, ChannelAccount account, ListingTaskAction action = ListingTaskAction.Post)
    {
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        AppResult<ApproveListingTasksResultDto> result = await Tasks(db, world).ApproveAsync(
            new ApproveListingTasksRequest([new ApproveListingTaskInput(world.Item, account.Id, action, 95m)]), CancellationToken.None);
        Assert.Empty(result.Value!.Refused);
        return Assert.Single(result.Value.Approved);
    }

    [Fact]
    public async Task An_item_on_one_marketplace_is_a_gap_on_each_of_the_others_but_not_the_storefront()
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);

        ChannelCoverageDto coverage = (await Coverage(db, world).BrowseAsync(null, "detroit", 1, 25, CancellationToken.None)).Value!;

        Assert.Equal(1, coverage.Total);
        Assert.Equal(3, coverage.Accounts.Count);
        Assert.Equal([0, 1, 1], coverage.Accounts.Select(account => account.MissingCount).Order());
        CoverageItemDto item = Assert.Single(coverage.Items);
        Assert.Empty(item.Blockers);
        Assert.Equal(ChannelCoverageState.Live, item.Cells.Single(cell => cell.ChannelAccountId == world.Ebay.Id).State);
        Assert.Equal(ChannelCoverageState.Missing, item.Cells.Single(cell => cell.ChannelAccountId == world.Poshmark.Id).State);
        Assert.Equal(0, (await Coverage(db, world).BrowseAsync(world.Ebay.Id, null, 1, 25, CancellationToken.None)).Value!.Total);
    }

    [Fact]
    public async Task Live_on_another_account_of_the_same_marketplace_is_not_a_gap()
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        ChannelAccount second = new() { OrganizationId = world.Org, Channel = "eBay", DisplayName = "eBay two" };
        db.ChannelAccounts.Add(second);
        await db.SaveChangesAsync();

        CoverageItemDto item = (await Coverage(db, world).ForItemAsync(world.Item, CancellationToken.None)).Value!;

        Assert.Equal(ChannelCoverageState.LiveOnSibling, item.Cells.Single(cell => cell.ChannelAccountId == second.Id).State);
        Assert.Equal(0, (await Coverage(db, world).BrowseAsync(second.Id, null, 1, 25, CancellationToken.None)).Value!.Total);
    }

    [Fact]
    public async Task Not_here_closes_the_gap_until_asked_again()
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        CoverageTarget target = new(world.Item, world.Mercari.Id);

        await Coverage(db, world).DecideAsync(new DecideCoverageRequest(CoverageDecision.NotHere, [target]), CancellationToken.None);
        Assert.Equal(0, (await Coverage(db, world).BrowseAsync(world.Mercari.Id, null, 1, 25, CancellationToken.None)).Value!.Total);

        await Coverage(db, world).DecideAsync(new DecideCoverageRequest(CoverageDecision.AskAgain, [target]), CancellationToken.None);
        Assert.Equal(1, (await Coverage(db, world).BrowseAsync(world.Mercari.Id, null, 1, 25, CancellationToken.None)).Value!.Total);
    }

    [Fact]
    public async Task Already_listed_records_the_listing_and_links_the_import_it_names()
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        db.PlatformListings.Add(new PlatformListing { OrganizationId = world.Org, Platform = "Poshmark", ExternalListingId = "6b104efdde4883e109eec9c1", Title = "Something else" });
        await db.SaveChangesAsync();

        AppResult<DecideCoverageResultDto> result = await Coverage(db, world).DecideAsync(
            new DecideCoverageRequest(CoverageDecision.AlreadyListed, [new(world.Item, world.Poshmark.Id)], "https://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1?x=1", 70m),
            CancellationToken.None);

        Assert.Equal(1, result.Value!.Changed);
        ChannelListing listing = await db.ChannelListings.SingleAsync(entry => entry.ChannelAccountId == world.Poshmark.Id);
        Assert.Equal(ChannelListingStatus.Active, listing.Status);
        Assert.Equal("6b104efdde4883e109eec9c1", listing.ExternalListingId);
        Assert.Equal("https://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1", listing.ExternalUrl);
        Assert.Equal(world.Item, (await db.PlatformListings.SingleAsync(entry => entry.OrganizationId == world.Org)).ReconciledInventoryItemId);
    }

    [Theory]
    [InlineData("https://evil.example/listing/Jacket-6b104efdde4883e109eec9c1")]
    [InlineData("https://poshmark.com.evil.example/listing/Jacket-6b104efdde4883e109eec9c1")]
    [InlineData("http://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1")]
    [InlineData("https://poshmark.com/closet/overhaul")]
    [InlineData("javascript:alert(1)")]
    public async Task A_link_that_is_not_one_of_its_listings_is_refused(string url)
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);

        AppResult<DecideCoverageResultDto> result = await Coverage(db, world).DecideAsync(
            new DecideCoverageRequest(CoverageDecision.AlreadyListed, [new(world.Item, world.Poshmark.Id)], url), CancellationToken.None);

        Assert.Equal(0, result.Value!.Changed);
        Assert.Single(result.Value.Refused);
    }

    [Fact]
    public async Task A_listing_there_that_looks_like_the_item_is_not_posted_twice_by_accident()
    {
        World world = await SeedAsync();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        db.PlatformListings.Add(new PlatformListing { OrganizationId = world.Org, Platform = "Poshmark", ExternalListingId = "a", Title = "Carhartt Detroit Jacket", Price = 80m });
        await db.SaveChangesAsync();

        ApproveListingTaskInput post = new(world.Item, world.Poshmark.Id, ListingTaskAction.Post);
        ApproveListingTasksResultDto refused = (await Tasks(db, world).ApproveAsync(new([post]), CancellationToken.None)).Value!;
        ApproveListingTasksResultDto allowed = (await Tasks(db, world).ApproveAsync(new([post with { AllowPossibleDuplicate = true }]), CancellationToken.None)).Value!;

        Assert.True(Assert.Single(refused.Refused).PossibleDuplicate);
        Assert.Single(allowed.Approved);
        Assert.Single((await Coverage(db, world).CandidatesAsync(world.Item, world.Poshmark.Id, CancellationToken.None)).Value!);
    }

    [Fact]
    public async Task An_approved_post_is_opened_by_one_browser_and_recorded_when_the_person_confirms()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Poshmark);
        Guid laptop = Guid.NewGuid(), desktop = Guid.NewGuid();

        await using (HaulScoutDbContext db = postgres.NewContext(world.Org))
        {
            Assert.Equal(AppErrorCode.SyncWrongAccount, (await Agent(db, world, laptop).OpenAsync(task.Id, new("someone-else"), CancellationToken.None)).Code);
            AgentListingTaskDto opened = (await Agent(db, world, laptop).OpenAsync(task.Id, new("overhaul"), CancellationToken.None)).Value!;
            Assert.Equal(95m, opened.Draft.Price);
            Assert.Equal([world.Photo], opened.Draft.PhotoIds);
            Assert.NotNull(await Agent(db, world, laptop).PhotoAsync(task.Id, world.Photo, CancellationToken.None));
        }

        await using (HaulScoutDbContext db = postgres.NewContext(world.Org))
        {
            Assert.Equal(AppErrorCode.SyncLeaseHeld, (await Agent(db, world, desktop).OpenAsync(task.Id, new("overhaul"), CancellationToken.None)).Code);
            Assert.Null(await Agent(db, world, desktop).PhotoAsync(task.Id, world.Photo, CancellationToken.None));
            Assert.Equal(AppErrorCode.SyncLeaseLost, (await Agent(db, world, desktop).CompleteAsync(task.Id, new(), CancellationToken.None)).Code);
            Assert.Equal(AppResultStatus.Ok, (await Agent(db, world, laptop).CompleteAsync(
                task.Id, new("https://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1"), CancellationToken.None)).Status);
        }

        await using HaulScoutDbContext after = postgres.NewContext(world.Org);
        ChannelListing listing = await after.ChannelListings.SingleAsync(entry => entry.ChannelAccountId == world.Poshmark.Id);
        Assert.Equal((ChannelListingStatus.Active, 95m), (listing.Status, listing.ListedPrice));
    }

    [Fact]
    public async Task A_browser_that_went_away_lets_go_after_a_while()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Poshmark);
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        await Agent(db, world, Guid.NewGuid()).OpenAsync(task.Id, new("overhaul"), CancellationToken.None);

        AppResult<AgentListingTaskDto> later = await Agent(db, world, Guid.NewGuid(), at: Now + ListingTask.HeldFor + TimeSpan.FromMinutes(1))
            .OpenAsync(task.Id, new("overhaul"), CancellationToken.None);

        Assert.Equal(AppResultStatus.Ok, later.Status);
    }

    [Fact]
    public async Task An_item_sold_before_it_is_opened_cancels_the_task()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Poshmark);
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        (await db.InventoryItems.SingleAsync(item => item.Id == world.Item)).Status = InventoryStatus.Sold;
        await db.SaveChangesAsync();

        AppResult<AgentListingTaskDto> opened = await Agent(db, world, Guid.NewGuid()).OpenAsync(task.Id, new("overhaul"), CancellationToken.None);

        Assert.Equal(AppResultStatus.Conflict, opened.Status);
        Assert.Equal(ListingTaskStatus.Cancelled, (await db.ListingTasks.SingleAsync(entry => entry.Id == task.Id)).Status);
    }

    [Fact]
    public async Task An_item_sold_while_the_form_was_open_is_recorded_as_needing_to_come_down()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Poshmark);
        Guid laptop = Guid.NewGuid();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        await Agent(db, world, laptop).OpenAsync(task.Id, new("overhaul"), CancellationToken.None);
        (await db.InventoryItems.SingleAsync(item => item.Id == world.Item)).Status = InventoryStatus.Sold;
        await db.SaveChangesAsync();

        await Agent(db, world, laptop).CompleteAsync(task.Id, new(), CancellationToken.None);

        Assert.Equal(ChannelListingStatus.PendingDelist, (await db.ChannelListings.SingleAsync(entry => entry.ChannelAccountId == world.Poshmark.Id)).Status);
    }

    [Fact]
    public async Task A_confirmed_delist_takes_the_listing_down_and_never_unsells_one()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Ebay, ListingTaskAction.Delist);
        Guid laptop = Guid.NewGuid();
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        await Agent(db, world, laptop).OpenAsync(task.Id, new("overhaul"), CancellationToken.None);
        (await db.ChannelListings.SingleAsync(entry => entry.ChannelAccountId == world.Ebay.Id)).Status = ChannelListingStatus.Sold;
        await db.SaveChangesAsync();

        await Agent(db, world, laptop).CompleteAsync(task.Id, new(), CancellationToken.None);

        Assert.Equal(ChannelListingStatus.Sold, (await db.ChannelListings.SingleAsync(entry => entry.ChannelAccountId == world.Ebay.Id)).Status);
    }

    [Fact]
    public async Task A_browser_paired_by_someone_who_lost_the_permission_sees_and_opens_nothing()
    {
        World world = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(world, world.Poshmark);
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        ListingTaskAgentService agent = Agent(db, world, Guid.NewGuid(), allowed: false);

        Assert.Equal(AppErrorCode.SyncNotPermitted, (await agent.ListAsync(CancellationToken.None)).Code);
        Assert.Equal(AppErrorCode.SyncNotPermitted, (await agent.OpenAsync(task.Id, new("overhaul"), CancellationToken.None)).Code);
    }

    [Fact]
    public async Task Another_organization_never_sees_it()
    {
        World mine = await SeedAsync();
        World theirs = await SeedAsync();
        ListingTaskDto task = await ApproveAsync(mine, mine.Poshmark);
        await using HaulScoutDbContext db = postgres.NewContext(theirs.Org);

        Assert.Equal(AppResultStatus.NotFound, (await Tasks(db, theirs).CancelAsync(task.Id, CancellationToken.None)).Status);
        Assert.Equal(AppResultStatus.NotFound, (await Agent(db, theirs, Guid.NewGuid()).OpenAsync(task.Id, new("overhaul"), CancellationToken.None)).Status);
        Assert.Equal(AppResultStatus.NotFound, (await Coverage(db, theirs).ForItemAsync(mine.Item, CancellationToken.None)).Status);
    }

    [Fact]
    public async Task Two_approvals_racing_make_one_task()
    {
        World world = await SeedAsync();
        await ApproveAsync(world, world.Poshmark);
        await using HaulScoutDbContext db = postgres.NewContext(world.Org);
        EfChannelCoverageStore store = new(db);
        store.Add(new ListingTask { OrganizationId = world.Org, InventoryItemId = world.Item, ChannelAccountId = world.Poshmark.Id, Action = ListingTaskAction.Post, ApprovedAt = Now });

        Assert.False(await store.TrySaveChangesAsync(CancellationToken.None));
    }

    [Theory]
    [InlineData("eBay", "https://www.ebay.com/itm/377296454991", "377296454991")]
    [InlineData("Vinted", "https://www.vinted.com/items/123456-blue-jacket", "123456")]
    [InlineData("Depop", "https://www.depop.com/products/overhaul-jacket-1508/", "overhaul-jacket-1508")]
    [InlineData("Depop", "https://www.depop.com/products/create/", null)]
    [InlineData("Depop", "https://www.depop.com/products/edit/overhaul-jacket-1508/", null)]
    [InlineData("Mercari", "https://www.mercari.com/us/item/m12345678901/", "m12345678901")]
    public void A_listing_is_known_by_its_address(string platform, string url, string? id) =>
        Assert.Equal(id, ListingPlatforms.Find(platform)!.ListingId(new Uri(url)));
}
