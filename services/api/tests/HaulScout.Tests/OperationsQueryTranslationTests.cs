using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using HaulScout.Application.Common;
using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Controllers;
using HaulScout.Api.Services;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Organizations;
using HaulScout.Application.Search;
using HaulScout.Application.Security;
using HaulScout.Application.Storefront;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Orders;
using HaulScout.Infrastructure.Search;
using HaulScout.Infrastructure.Storefront;
using HaulScout.Infrastructure.PlatformOrders;
using HaulScout.Infrastructure.Persistence;

using HaulScout.Application.Channels;

using HaulScout.Infrastructure.Channels;

namespace HaulScout.Tests;

/// <summary>
/// The same operations queries, against the engine that actually serves them.
///
/// The in-memory provider is LINQ-to-objects wearing a database costume: it happily runs a grouped
/// sum over a child collection that Npgsql cannot translate at all, so a query can pass every unit
/// test and then throw on the first real request. These rollups aggregate across navigations —
/// exactly the shape that does not always survive translation — so they are checked here too.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Integration")]
public sealed class OperationsQueryTranslationTests(PostgresFixture postgres)
{
    private sealed class StubCurrentUser(Guid organizationId, Guid userId) : ICurrentUserContext
    {
        public Guid OrganizationId => organizationId;
        public Guid? ActiveOrganizationId => organizationId;
        public Guid UserId => userId;
        public Task ResolveAsync() => Task.CompletedTask;
    }

    [Fact]
    public async Task Supplier_rollup_translates_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        InventoryItem item = new() { OrganizationId = org, Title = "Brass Lamp", Status = InventoryStatus.ReadyToList };
        db.InventoryItems.Add(item);
        AcquisitionLot lot = new()
        {
            OrganizationId = org,
            Name = "Estate sale",
            SupplierName = "Maple St Estate",
            PurchaseSubtotal = 100m,
            ShippingCost = 20m,
            PurchasedAt = DateTimeOffset.UtcNow.AddDays(-3),
        };
        lot.Items.Add(new AcquisitionLotItem { OrganizationId = org, InventoryItemId = item.Id, AllocatedCost = 90m });
        db.AcquisitionLots.Add(lot);
        db.AcquisitionLots.Add(new AcquisitionLot { OrganizationId = org, Name = "Anonymous haul", PurchaseSubtotal = 30m });
        await db.SaveChangesAsync();

        AcquisitionLotsController controller = AcquisitionLotsControllerFactory.Create(db, new StubCurrentUser(org, user));
        SupplierRollupListDto rollup = Value(await controller.Suppliers(CancellationToken.None));

        Assert.Equal(150m, rollup.TotalSpend);
        Assert.Equal(2, rollup.TotalLots);
        SupplierRollupDto maple = Assert.Single(rollup.Suppliers, supplier => supplier.Attributed);
        Assert.Equal(120m, maple.Spend);
        Assert.Equal(1, maple.Items);
        Assert.NotNull(maple.LastPurchase);
    }

    [Fact]
    public async Task Lot_browse_summary_translates_to_sql()
    {
        // The riskiest shape in the change: a sum over each lot's items inside a grouped aggregate.
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        InventoryItem item = new() { OrganizationId = org, Title = "Brass Lamp", Status = InventoryStatus.ReadyToList };
        db.InventoryItems.Add(item);
        AcquisitionLot lot = new() { OrganizationId = org, Name = "Estate sale", PurchaseSubtotal = 100m, ShippingCost = 20m };
        lot.Items.Add(new AcquisitionLotItem { OrganizationId = org, InventoryItemId = item.Id, AllocatedCost = 90m });
        db.AcquisitionLots.Add(lot);
        await db.SaveChangesAsync();

        AcquisitionLotsController controller = AcquisitionLotsControllerFactory.Create(db, new StubCurrentUser(org, user));
        AcquisitionLotListDto result = Value(await controller.Browse(search: null, page: 1, pageSize: 25, CancellationToken.None));

        Assert.Equal(120m, result.Summary.TotalSpend);
        Assert.Equal(90m, result.Summary.TotalAllocated);
        Assert.Equal(30m, result.Summary.Unallocated);
        Assert.Single(result.Items);
    }

    [Fact]
    public async Task Lot_search_translates_to_sql_and_ignores_case()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        db.AcquisitionLots.AddRange(
            new AcquisitionLot { OrganizationId = org, Name = "Maple St estate", PurchaseSubtotal = 100m },
            new AcquisitionLot { OrganizationId = org, Name = "Auction pickup", SupplierName = "Northside", PurchaseSubtotal = 400m });
        await db.SaveChangesAsync();

        AcquisitionLotsController controller = AcquisitionLotsControllerFactory.Create(db, new StubCurrentUser(org, user));

        Assert.Equal("Maple St estate", Single(await controller.Browse("MAPLE", 1, 25, CancellationToken.None)).Name);
        Assert.Equal("Auction pickup", Single(await controller.Browse("northside", 1, 25, CancellationToken.None)).Name);
    }

    [Fact]
    public async Task Bench_work_and_ownership_filters_translate_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        db.InventoryItems.AddRange(
            new InventoryItem { OrganizationId = org, Title = "Untested amp", Status = InventoryStatus.ReadyToList, FunctionalStatus = InventoryFunctionalStatus.Untested },
            new InventoryItem { OrganizationId = org, Title = "Customer turntable", Status = InventoryStatus.ReadyToList, OwnershipType = InventoryOwnershipType.CustomerRepair },
            new InventoryItem { OrganizationId = org, Title = "Consigned chair", Status = InventoryStatus.ReadyToList, OwnershipType = InventoryOwnershipType.Consigned, SellerAskingPrice = 200m },
            new InventoryItem { OrganizationId = org, Title = "Working lamp", Status = InventoryStatus.ReadyToList, FunctionalStatus = InventoryFunctionalStatus.FullyFunctional });
        await db.SaveChangesAsync();

        InventoryQueryService queries = new(new EfInventoryStore(db), new StubCurrentUser(org, user));

        InventoryListDto bench = await queries.BrowseAsync(
            null, null, false, null, null, null, true, 1, 25, ownership: null, needsBenchWork: true, lotCandidates: false, CancellationToken.None);
        Assert.Equal(2, bench.Total);
        Assert.Equal(1, bench.Summary.CustomerOwned);

        InventoryListDto consigned = await queries.BrowseAsync(
            null, null, false, null, null, null, true, 1, 25, InventoryOwnershipType.Consigned, false, false, CancellationToken.None);
        Assert.Equal(1, consigned.Total);
        Assert.Equal(200m, consigned.Summary.AskingValue);
    }

    [Fact]
    public async Task Inventory_rows_carry_channels_sales_and_lifecycle_counts()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        ChannelAccount ebay = new() { OrganizationId = org, Channel = "eBay", DisplayName = "eBay" };
        ChannelAccount depop = new() { OrganizationId = org, Channel = "Depop", DisplayName = "Depop" };
        ChannelAccount posh = new() { OrganizationId = org, Channel = "Poshmark", DisplayName = "Poshmark" };
        InventoryItem listed = new() { OrganizationId = org, Title = "Brass lamp", Status = InventoryStatus.Listed, PurchasedAt = DateTimeOffset.UtcNow.AddDays(-40) };
        InventoryItem sold = new() { OrganizationId = org, Title = "Brass bowl", Status = InventoryStatus.Sold };
        Order order = new() { OrganizationId = org, OrderNumber = "SH-9", Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid };
        db.AddRange(ebay, depop, posh, listed, sold, order);
        db.ChannelListings.AddRange(
            new ChannelListing { OrganizationId = org, InventoryItem = listed, ChannelAccount = ebay, Status = ChannelListingStatus.Active, ListedPrice = 24m },
            new ChannelListing { OrganizationId = org, InventoryItem = listed, ChannelAccount = depop, Status = ChannelListingStatus.Active, ListedPrice = 22m },
            new ChannelListing { OrganizationId = org, InventoryItem = listed, ChannelAccount = posh, Status = ChannelListingStatus.Delisted });
        Sale sale = new() { OrganizationId = org, InventoryItem = sold, Order = order, Platform = "eBay", SoldPrice = 30m, CostOfGoods = 5m, Status = SaleStatus.Recorded, SoldAt = DateTimeOffset.UtcNow };
        sale.RecomputeNet();
        db.Sales.Add(sale);
        await db.SaveChangesAsync();

        InventoryQueryService queries = new(new EfInventoryStore(db), new StubCurrentUser(org, user));
        InventoryListDto active = await queries.BrowseAsync(
            null, InventoryLifecycleGroup.Active, false, "brass", null, "acquiredAt", true, 1, 25, null, false, false, CancellationToken.None);
        InventoryListDto all = await queries.BrowseAsync(
            null, null, false, "brass", null, null, true, 1, 25, null, false, false, CancellationToken.None);

        InventoryRowFactsDto row = Assert.Single(active.Facts!);
        Assert.Equal(["Depop", "eBay"], row.Channels.Select(channel => channel.Platform));
        Assert.Equal(1, active.LifecycleCounts!.Single(count => count.Group == InventoryLifecycleGroup.Active).Count);
        Assert.Equal(1, active.LifecycleCounts!.Single(count => count.Group == InventoryLifecycleGroup.Sold).Count);
        InventoryRowFactsDto soldRow = all.Facts!.Single(facts => facts.InventoryItemId == sold.Id);
        Assert.Equal(order.Id, soldRow.OrderId);
        Assert.Equal(25m, soldRow.NetProfit);
    }

    [Fact]
    public async Task Moving_items_to_a_location_updates_them_together()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        InventoryItem first = new() { OrganizationId = org, Title = "Lamp", Status = InventoryStatus.ReadyToList };
        InventoryItem second = new() { OrganizationId = org, Title = "Bowl", Status = InventoryStatus.ReadyToList, StorageLocation = "Old shelf" };
        db.AddRange(first, second);
        await db.SaveChangesAsync();

        InventoryStatusWorkflowService statuses = new(new EfInventoryStore(db), new StubCurrentUser(org, user), TimeProvider.System);
        AppResult<BulkInventoryUpdateResultDto> result = await statuses.SetLocationAsync(
            new SetInventoryLocationRequest([first.Id, second.Id, Guid.NewGuid()], "  Bin B3 "), CancellationToken.None);

        Assert.Equal(2, result.Value!.Updated);
        Assert.Equal(1, result.Value.NotFound);
        await using HaulScoutDbContext fresh = postgres.NewContext(org);
        Assert.All(await fresh.InventoryItems.ToListAsync(), item => Assert.Equal("Bin B3", item.StorageLocation));
    }

    [Fact]
    public async Task Lot_candidates_and_sale_candidate_search_translate_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        AcquisitionLot lot = new() { OrganizationId = org, Name = "Estate pickup", PurchaseSubtotal = 50m };
        InventoryItem inLot = new() { OrganizationId = org, Title = "Lotted lamp", Status = InventoryStatus.ReadyToList };
        InventoryItem bundled = new() { OrganizationId = org, Title = "Bundled lamp", Status = InventoryStatus.Bundled };
        InventoryItem loose = new() { OrganizationId = org, Title = "Loose lamp", Status = InventoryStatus.ReadyToList, Barcode = "0712345" };
        db.AddRange(lot, inLot, bundled, loose);
        db.AcquisitionLotItems.Add(new AcquisitionLotItem { OrganizationId = org, AcquisitionLot = lot, InventoryItem = inLot, AllocatedCost = 50m });
        await db.SaveChangesAsync();

        StubCurrentUser currentUser = new(org, user);
        InventoryListDto candidates = await new InventoryQueryService(new EfInventoryStore(db), currentUser).BrowseAsync(
            null, InventoryLifecycleGroup.Active, false, "LAMP", null, null, true, 1, 25, null, false, lotCandidates: true, CancellationToken.None);
        IReadOnlyList<SaleCandidateDto> byBarcode = await new HaulScout.Infrastructure.Sales.EfSalesChannelStore(db, currentUser)
            .ListSaleCandidatesAsync("0712345", 10, CancellationToken.None);

        Assert.Equal("Loose lamp", Assert.Single(candidates.Items).Title);
        Assert.Equal(1, candidates.Total);
        Assert.Equal(loose.Id, Assert.Single(byBarcode).InventoryItemId);
    }

    [Fact]
    public async Task Finding_orders_by_buyer_translates_to_sql_and_ignores_case()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        db.PlatformOrders.AddRange(
            new PlatformOrder { OrganizationId = org, Platform = "Depop", ExternalOrderId = "depop-aaa", BuyerReference = "FloralFan", KeysAreDerived = true },
            new PlatformOrder { OrganizationId = org, Platform = "Depop", ExternalOrderId = "depop-bbb", BuyerReference = "someone-else" });
        await db.SaveChangesAsync();

        IReadOnlyList<PlatformOrder> found = await new EfPlatformOrderStore(db, new OrderAssembler(db, new StubCurrentUser(org, user)))
            .ListOrdersByBuyersAsync(org, ["floralfan"], CancellationToken.None);

        Assert.Equal("depop-aaa", Assert.Single(found).ExternalOrderId);
    }

    [Fact]
    public async Task Order_browse_translates_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        db.Orders.AddRange(
            new Order { OrganizationId = org, OrderNumber = "SH-0001", Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid, GrandTotal = 100m },
            new Order { OrganizationId = org, OrderNumber = "SH-0002", Status = OrderStatus.Pending, PaymentStatus = PaymentStatus.Pending, GrandTotal = 400m });
        await db.SaveChangesAsync();

        StubCurrentUser currentUser = new(org, user);
        OrdersWorkflowService orders = OrdersServiceFactory.Create(db, currentUser);

        OrderListDto all = await orders.BrowseAsync(null, null, null, 1, 25, CancellationToken.None);
        Assert.Equal(2, all.Total);
        Assert.Equal(100m, all.Summary.CapturedRevenue);

        OrderListDto searched = await orders.BrowseAsync(null, "SH-0002", null, 1, 25, CancellationToken.None);
        Assert.Equal("SH-0002", Assert.Single(searched.Items).OrderNumber);

        // Narrowing the view is a question about what to look at, not a claim that the rest of the
        // book stopped existing. A captured-revenue figure that falls as you type is worse than none,
        // and the first cut of this did exactly that.
        Assert.Equal(2, searched.Summary.TotalOrders);
        Assert.Equal(100m, searched.Summary.CapturedRevenue);
    }

    [Fact]
    public async Task Order_search_by_item_title_and_tracking_translates_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        InventoryItem item = new() { OrganizationId = org, Title = "Brass Lamp", Status = InventoryStatus.Sold };
        db.InventoryItems.Add(item);
        Order order = new()
        {
            OrganizationId = org,
            OrderNumber = "SH-0003",
            Status = OrderStatus.Shipped,
            PaymentStatus = PaymentStatus.Paid,
            TrackingNumber = "9400111",
            ShippingCarrier = "USPS",
        };
        db.Orders.Add(order);
        db.OrderLines.Add(new OrderLine { OrganizationId = org, Order = order, InventoryItemId = item.Id, TitleSnapshot = "Brass Lamp", Quantity = 1 });
        db.Orders.Add(new Order { OrganizationId = org, OrderNumber = "SH-0004", Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid });
        await db.SaveChangesAsync();

        OrdersWorkflowService orders = OrdersServiceFactory.Create(db, new StubCurrentUser(org, user));

        OrderListDto byTitle = await orders.BrowseAsync(null, "brass", null, 1, 25, CancellationToken.None);
        OrderSummaryDto found = Assert.Single(byTitle.Items);
        Assert.Equal("Brass Lamp", found.LeadItemTitle);
        Assert.Equal("SH-0003", Assert.Single((await orders.BrowseAsync(null, "9400", null, 1, 25, CancellationToken.None)).Items).OrderNumber);
    }

    [Fact]
    public async Task Cancelling_an_order_reverses_its_sales_inside_one_transaction()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        InventoryItem item = new() { OrganizationId = org, Title = "Brass Lamp", PurchasePrice = 40m, Status = InventoryStatus.Sold };
        db.InventoryItems.Add(item);
        Order order = new() { OrganizationId = org, OrderNumber = "SH-0005", Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid };
        db.Orders.Add(order);
        Sale sale = new()
        {
            OrganizationId = org,
            InventoryItem = item,
            Order = order,
            Platform = "Storefront",
            SoldPrice = 100m,
            CostOfGoods = 40m,
            Status = SaleStatus.Recorded,
            SoldAt = DateTimeOffset.UtcNow.AddDays(-1),
        };
        sale.RecomputeNet();
        db.Sales.Add(sale);
        await db.SaveChangesAsync();

        OrdersWorkflowService orders = OrdersServiceFactory.Create(db, new StubCurrentUser(org, user));
        AppResult<OrderDetailDto> result = await orders.UpdateStatusAsync(order.Id, new UpdateOrderStatusRequest(OrderStatus.Cancelled), CancellationToken.None);

        Assert.Equal(AppResultStatus.Ok, result.Status);
        await using HaulScoutDbContext fresh = postgres.NewContext(org);
        Assert.Equal(SaleStatus.Cancelled, (await fresh.Sales.SingleAsync(entry => entry.Id == sale.Id)).Status);
        Assert.Equal(OrderStatus.Cancelled, (await fresh.Orders.SingleAsync(entry => entry.Id == order.Id)).Status);
    }

    [Fact]
    public async Task Global_search_translates_to_sql()
    {
        // Four queries across four tables, all lowered and matched. If any of them cannot translate,
        // the palette is broken everywhere at once rather than on one screen.
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        db.InventoryItems.Add(new InventoryItem
        {
            OrganizationId = org,
            Title = "Vintage brass banker's lamp",
            Brand = "Emeralite",
            Barcode = "0123456789",
            StorageLocation = "Shelf B4",
            Status = InventoryStatus.ReadyToList,
        });
        db.Orders.Add(new Order
        {
            OrganizationId = org,
            OrderNumber = "SH-1042",
            Channel = "Storefront",
            ShipToName = "Dana Brooks",
            Status = OrderStatus.Paid,
        });
        db.Customers.Add(new Customer { OrganizationId = org, DisplayName = "Dana Brooks", Email = "dana@example.com" });
        db.AcquisitionLots.Add(new AcquisitionLot { OrganizationId = org, Name = "Maple St estate", PurchaseSubtotal = 100m });
        await db.SaveChangesAsync();

        SearchService controller = new(new EfSearchStore(db), new StubCurrentUser(org, user), new AllowAllAuthorizer());

        Assert.Single(Hits(await controller.SearchAsync("BANKER", CancellationToken.None), "inventory"));
        Assert.Single(Hits(await controller.SearchAsync("shelf b4", CancellationToken.None), "inventory"));
        Assert.Single(Hits(await controller.SearchAsync("sh-1042", CancellationToken.None), "order"));
        Assert.Single(Hits(await controller.SearchAsync("dana@", CancellationToken.None), "customer"));
        Assert.Single(Hits(await controller.SearchAsync("maple", CancellationToken.None), "purchase"));
    }

    [Fact]
    public async Task Operator_console_translates_to_sql()
    {
        // Counts through the inventory filters, a sum over each lot's items, a grouped sum over sales:
        // every shape here has to survive translation, or the home page fails for everyone at once.
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;

        InventoryItem lamp = new()
        {
            OrganizationId = org,
            Title = "Brass lamp",
            Status = InventoryStatus.ReadyToList,
            PurchasePrice = 10m,
            EstimatedSalePrice = 40m,
            PurchasedAt = DateTimeOffset.UtcNow.AddDays(-90),
        };
        db.InventoryItems.Add(lamp);
        AcquisitionLot lot = new() { OrganizationId = org, Name = "Estate sale", PurchaseSubtotal = 100m };
        lot.Items.Add(new AcquisitionLotItem { OrganizationId = org, InventoryItemId = lamp.Id, AllocatedCost = 60m });
        db.AcquisitionLots.Add(lot);
        db.Orders.Add(new Order { OrganizationId = org, OrderNumber = "SH-1", Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid, GrandTotal = 80m });
        await db.SaveChangesAsync();

        StubCurrentUser currentUser = new(org, user);
        OrderAssembler assembler = new(db, currentUser);
        InventoryQueryService inventory = new(new EfInventoryStore(db), currentUser);
        OperatorConsoleService console = new(
            db,
            currentUser,
            new AllowAllAuthorizer(),
            OrdersServiceFactory.Create(db, currentUser, assembler),
            inventory,
            new EfStorefrontOfferStore(db),
            new EfPlatformOrderStore(db, assembler),
            new ChannelDelistService(new EfChannelDelistStore(db), currentUser, TimeProvider.System),
            new SoldListingService(new EfSoldListingStore(db), currentUser, TimeProvider.System),
            new BusinessReportService(db, currentUser),
            TimeProvider.System);

        OperatorConsoleDto result = await console.BuildAsync(CancellationToken.None);

        Assert.Equal(1, result.Queues.Single(queue => queue.Key == "orders.toPack").Count);
        Assert.Equal(1, result.Queues.Single(queue => queue.Key == "inventory.aged").Count);
        Assert.Equal(40m, result.Queues.Single(queue => queue.Key == "purchases.unallocated").Amount);
        Assert.Equal(1, result.Inventory!.ActiveItems);
        Assert.NotNull(result.Money);

        DashboardSummaryDto legacy = await console.LegacySummaryAsync(CancellationToken.None);
        Assert.Equal(1, legacy.CurrentInventoryCount);
        Assert.Equal(1, legacy.StaleInventoryCount);
    }

    private sealed class AllowAllAuthorizer : IOrganizationAuthorizer
    {
        public Task RequirePermission(Guid organizationId, string permission, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<bool> HasPermission(Guid organizationId, string permission, CancellationToken cancellationToken) => Task.FromResult(true);
        public Task<IReadOnlyList<string>> ListPermissions(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(HaulScoutPermissions.All);

        public Task RequireOwner(Guid organizationId, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private static IReadOnlyList<SearchHitDto> Hits(SearchResultsDto result, string kind) =>
        result.Groups.SingleOrDefault(group => group.Kind == kind)?.Hits ?? [];

    private static AcquisitionLotDto Single(ActionResult<AcquisitionLotListDto> result) =>
        Assert.Single(Value(result).Items);

    private static T Value<T>(ActionResult<T> result) => result.Value
        ?? throw new InvalidOperationException($"expected a value, got {result.Result?.GetType().Name}");

    [Fact]
    public async Task Customer_list_totals_translate_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        DateTimeOffset latest = new(2026, 12, 20, 0, 0, 0, TimeSpan.Zero);
        Customer buyer = new() { OrganizationId = org, DisplayName = "Buyer" };
        buyer.ChannelIdentities.Add(new CustomerChannelIdentity { OrganizationId = org, Channel = "eBay", ExternalUserId = "buyer1" });
        db.Customers.AddRange(buyer, new Customer { OrganizationId = org, DisplayName = "Never bought" });
        db.Orders.AddRange(
            new Order { OrganizationId = org, OrderNumber = "SH-1", Customer = buyer, PaymentStatus = PaymentStatus.Paid, GrandTotal = 40m },
            new Order { OrganizationId = org, OrderNumber = "SH-2", Customer = buyer, PaymentStatus = PaymentStatus.Pending, GrandTotal = 25m });
        await db.SaveChangesAsync();
        await db.Orders.Where(order => order.OrderNumber == "SH-2").ExecuteUpdateAsync(set => set.SetProperty(order => order.CreatedAt, latest));
        await db.Orders.Where(order => order.OrderNumber == "SH-1").ExecuteUpdateAsync(set => set.SetProperty(order => order.CreatedAt, latest.AddDays(-1)));
        CustomersController controller = new(db, new StubCurrentUser(org, user));

        IReadOnlyList<CustomerSummaryDto> customers = (await controller.List(null, null, CancellationToken.None)).Value!;

        CustomerSummaryDto found = Assert.Single(customers, customer => customer.Id == buyer.Id);
        Assert.Equal((2, 40m, latest), (found.OrderCount, found.LifetimeSpend, found.LastOrderAt!.Value));
        Assert.Equal(["eBay"], found.Channels!);
        CustomerSummaryDto empty = Assert.Single(customers, customer => customer.Id != buyer.Id);
        Assert.Equal((0, 0m, null), (empty.OrderCount, empty.LifetimeSpend, empty.LastOrderAt));
        Assert.Equal(2, (await controller.Get(buyer.Id, CancellationToken.None)).Value!.Orders.Count);
    }

    [Fact]
    public async Task Sales_browse_pages_and_sums_in_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        Sale Add(string title, SaleStatus status, bool remitted)
        {
            Sale sale = new()
            {
                OrganizationId = org,
                InventoryItem = new InventoryItem { OrganizationId = org, Title = title, Status = InventoryStatus.Sold },
                Platform = "eBay",
                SoldPrice = 100m,
                ShippingCharged = 5m,
                CostOfGoods = 20m,
                PlatformFees = 10m,
                SuppliesCost = 1m,
                OtherCosts = 2m,
                SalesTaxCollected = 7m,
                TaxRemittedByPlatform = remitted,
                Status = status,
                SoldAt = DateTimeOffset.UtcNow,
            };
            sale.RecomputeNet();
            db.Sales.Add(sale);
            return sale;
        }

        Sale refunded = Add("Lamp", SaleStatus.Delivered, remitted: false);
        Add("Mug", SaleStatus.Delivered, remitted: true);
        Add("Coat", SaleStatus.Cancelled, remitted: false);
        db.Refunds.Add(new Refund { OrganizationId = org, Sale = refunded, ItemAmount = 15m, ShippingRefunded = 1m, Reason = "scratch", RecordedByUserId = user });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        SaleQueryService queries = new(db, new StubCurrentUser(org, user));

        SaleListDto page = await queries.BrowseAsync(null, null, "item", false, 2, 1, CancellationToken.None);

        Assert.Equal((3, 3), (page.Total, page.PageCount));
        SaleDto lamp = Assert.Single(page.Items);
        Assert.Equal(("Lamp", 16m), (lamp.InventoryItemTitle, lamp.TotalRefunded));
        Assert.Equal((2, 200m, 14m, 7m, 16m), (page.Summary.RealizedCount, page.Summary.ItemSales, page.Summary.SalesTaxCollected, page.Summary.SalesTaxOwed, page.Summary.TotalRefunded));
        Assert.Equal(1, (await queries.BrowseAsync(null, "mug", "netProfit", true, 1, 25, CancellationToken.None)).Total);
        Assert.Equal(0m, (await queries.BrowseAsync(null, "nothing", null, true, 1, 25, CancellationToken.None)).Summary.TotalRefunded);
    }

    [Fact]
    public async Task Budget_summary_and_inventory_tab_counts_translate_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        StubCurrentUser currentUser = new(org, user);
        db.Expenses.AddRange(
            new Expense { OrganizationId = org, Category = ExpenseCategory.InventoryPurchase, Description = "Lamp", Amount = 30m },
            new Expense { OrganizationId = org, Category = ExpenseCategory.Supplies, Description = "Boxes", Amount = 12.5m });
        db.InventoryItems.AddRange(
            new InventoryItem { OrganizationId = org, Title = "Lamp", Status = InventoryStatus.ReadyToList },
            new InventoryItem { OrganizationId = org, Title = "Mug", Status = InventoryStatus.Listed },
            new InventoryItem { OrganizationId = org, Title = "Coat", Status = InventoryStatus.Sold });
        await db.SaveChangesAsync();

        BudgetSummaryDto budget = (await new BudgetsController(db, currentUser).Summary(CancellationToken.None)).Value!;
        InventoryListDto sold = await new InventoryQueryService(new EfInventoryStore(db), currentUser).BrowseAsync(
            InventoryStatus.Sold, null, false, null, null, null, true, 1, 25, null, false, false, CancellationToken.None);

        Assert.Equal((42.5m, 30m), (budget.TotalExpenses, budget.InventoryPurchases));
        Assert.Equal(1, sold.Total);
        Assert.Equal(3, sold.LifecycleCounts!.Sum(entry => entry.Count));
        Assert.Equal(2, sold.LifecycleCounts!.Single(entry => entry.Group == InventoryLifecycleGroup.Active).Count);
    }

    [Fact]
    public async Task Several_order_queues_are_read_in_three_queries()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await db.DisposeAsync();
        CommandCounter counter = new();
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        await using HaulScoutDbContext counted = new(
            new DbContextOptionsBuilder<HaulScoutDbContext>().UseNpgsql(postgres.ConnectionString).AddInterceptors(counter).Options, tenant);
        counted.Orders.AddRange(Enumerable.Range(0, 4).Select(index => new Order
        {
            OrganizationId = org,
            OrderNumber = $"SH-{index}",
            Status = OrderStatus.Paid,
            PaymentStatus = PaymentStatus.Paid,
            PaidAt = DateTimeOffset.UtcNow,
        }));
        await counted.SaveChangesAsync();
        counter.Count = 0;

        OrderStagesView view = await OrdersServiceFactory.Create(counted, new StubCurrentUser(org, user))
            .BrowseStagesAsync(Enum.GetValues<OrderWorkflowStage>(), 2, CancellationToken.None);

        Assert.Equal(3, counter.Count);
        Assert.Equal(4, view.Counts.Values.Sum());
        Assert.Equal(2, view.Orders.Values.Sum(orders => orders.Count));
    }

    [Fact]
    public async Task An_order_workspace_takes_as_many_queries_for_four_lines_as_for_one()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        (Order small, Sale[] _) = await OrderWorkspaceTests.SeedAsync(db, org, user, "Lamp");
        (Order large, Sale[] _) = await OrderWorkspaceTests.SeedAsync(db, org, user, "Chair", "Rug", "Vase", "Clock");
        CommandCounter counter = new();
        await using HaulScoutDbContext counted = Counted(org, counter);
        OrdersWorkflowService orders = OrdersServiceFactory.Create(counted, new StubCurrentUser(org, user));

        await orders.GetAsync(large.Id, CancellationToken.None);
        int detail = counter.Count;
        counter.Count = 0;
        await orders.GetWorkspaceAsync(small.Id, CancellationToken.None);
        int one = counter.Count;
        counter.Count = 0;
        OrderWorkspaceDto workspace = (await orders.GetWorkspaceAsync(large.Id, CancellationToken.None)).Value!;

        Assert.Equal(detail + 3, counter.Count);
        Assert.Equal(one, counter.Count);
        Assert.Equal(4, workspace.LineDetails.Count);
        Assert.All(workspace.LineDetails, line => Assert.Equal((1, 2, 2), (line.Returns.Count, line.Refunds.Count, line.Corrections.Count)));
    }

    [Fact]
    public async Task An_inventory_batch_takes_the_same_queries_however_many_items()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext _ = db;
        InventoryItem[] items = [.. Enumerable.Range(0, 5).Select(index => new InventoryItem
        {
            OrganizationId = org,
            Title = $"Lamp {index}",
            Photos = { new InventoryPhoto { ContentType = "image/png", Content = new() { OriginalBytes = [1], ThumbnailBytes = [1] } } },
        })];
        items[0].BundleComponents.Add(new InventoryBundleComponent { OrganizationId = org, ComponentInventoryItemId = items[1].Id, TitleSnapshot = "Was" });
        db.InventoryItems.AddRange(items);
        await db.SaveChangesAsync();
        CommandCounter counter = new();
        await using HaulScoutDbContext counted = Counted(org, counter);
        InventoryQueryService queries = new(new EfInventoryStore(counted), new StubCurrentUser(org, user));

        await queries.GetManyAsync(new BatchInventoryRequest([items[0].Id]), CancellationToken.None);
        int one = counter.Count;
        counter.Count = 0;
        IReadOnlyList<InventoryItemDto> found = (await queries.GetManyAsync(
            new BatchInventoryRequest([.. items.Select(item => item.Id)]), CancellationToken.None)).Value!;

        Assert.Equal(one, counter.Count);
        Assert.Equal(items.Select(item => item.Id), found.Select(item => item.Id));
        Assert.All(found, item => Assert.Single(item.Photos));
        Assert.Equal("Lamp 1", Assert.Single(found[0].BundleComponents).ComponentTitle);
    }

    private HaulScoutDbContext Counted(Guid org, CommandCounter counter)
    {
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        return new HaulScoutDbContext(
            new DbContextOptionsBuilder<HaulScoutDbContext>().UseNpgsql(postgres.ConnectionString).AddInterceptors(counter).Options, tenant);
    }

    [Fact]
    public async Task Storefront_shelf_and_photo_queries_translate_to_sql()
    {
        (HaulScoutDbContext db, Guid org, Guid _) = await postgres.NewOrganizationAsync();
        await using HaulScoutDbContext scope = db;
        (await db.Organizations.SingleAsync(entry => entry.Id == org)).StoreDomain = $"{org:N}.example.com";
        InventoryPhoto photo = new() { ContentType = "image/png", Content = new() { OriginalBytes = [1, 2], ThumbnailBytes = [3] } };
        InventoryItem item = new() { Title = "Lamp", Category = "Home", Status = InventoryStatus.Listed, EstimatedSalePrice = 30m, Photos = { photo } };
        db.InventoryItems.Add(item);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        EfStorefrontCatalogStore store = new(db);

        foreach (CatalogSort sort in Enum.GetValues<CatalogSort>())
        {
            Assert.Single((await store.BrowseAsync(org, "Home", "lam", 0, 10, 30m, false, sort)).Rows);
        }

        Assert.Equal([("Home", 1)], await store.ListCategoriesAsync(org, CancellationToken.None));
        Assert.Equal(photo.Id, (await store.FindPublicPhotoAsync(photo.Id, CancellationToken.None))!.Id);
        InventoryPhoto thumbnail = (await store.LoadPublicPhotoAsync(photo.Id, fullSize: false, CancellationToken.None))!;
        Assert.Equal([3], thumbnail.Content?.ThumbnailBytes!);
        Assert.Null(thumbnail.Content?.OriginalBytes);
        EfInventoryPhotoStore owned = new(db);
        Assert.NotNull(await owned.FindPhotoVersionAsync(org, item.Id, photo.Id, CancellationToken.None));
    }

    private sealed class CommandCounter : DbCommandInterceptor
    {
        public int Count { get; set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Count++;
            return ValueTask.FromResult(result);
        }
    }
}
