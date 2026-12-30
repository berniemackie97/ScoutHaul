using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Controllers;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

/// <summary>The order screen in one read: the order, and what happened to each line's sale since.</summary>
public sealed class OrderWorkspaceTests
{
    private sealed class StubCurrentUser(Guid organizationId, Guid userId) : ICurrentUserContext
    {
        public Guid OrganizationId => organizationId;
        public Guid? ActiveOrganizationId => organizationId;
        public Guid UserId => userId;
        public Task ResolveAsync() => Task.CompletedTask;
    }

    /// <summary>An order with a line per title, each sold; every sale has two refunds, two corrections and a return.</summary>
    internal static async Task<(Order Order, Sale[] Sales)> SeedAsync(HaulScoutDbContext db, Guid org, Guid user, params string[] titles)
    {
        DateTimeOffset now = DateTimeOffset.UtcNow;
        Order order = new() { OrganizationId = org, OrderNumber = $"SH-{Guid.NewGuid():N}"[..12], Status = OrderStatus.Paid, PaymentStatus = PaymentStatus.Paid };
        List<Sale> sales = [];
        foreach (string title in titles)
        {
            InventoryItem item = new() { OrganizationId = org, Title = title, Status = InventoryStatus.Sold };
            Sale sale = new() { OrganizationId = org, InventoryItem = item, InventoryItemId = item.Id, Order = order, Platform = "eBay", SoldPrice = 40m };
            order.Lines.Add(new OrderLine { OrganizationId = org, InventoryItemId = item.Id, InventoryItem = item, TitleSnapshot = title, UnitPrice = 40m, LineTotal = 40m });
            db.Sales.Add(sale);
            sales.Add(sale);
            for (int step = 1; step <= 2; step++)
            {
                db.Refunds.Add(new Refund { OrganizationId = org, SaleId = sale.Id, ItemAmount = step, Reason = $"{title} refund {step}", RefundedAt = now.AddHours(step), RecordedByUserId = user });
                db.SaleCorrections.Add(new SaleCorrection { OrganizationId = org, SaleId = sale.Id, CorrectedByUserId = user, Reason = $"{title} correction {step}", BeforeJson = "{}", AfterJson = "{}", Version = step });
            }

            db.Returns.Add(Return.Open(org, sale, "Did not fit", null, user, now));
        }

        db.Orders.Add(order);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        return (order, [.. sales]);
    }

    private static async Task<(HaulScoutDbContext Db, Guid Org, Guid User)> NewDatabaseAsync()
    {
        Guid org = Guid.NewGuid();
        TenantContext tenant = new();
        tenant.SetOrganization(org);
        HaulScoutDbContext db = new(
            new DbContextOptionsBuilder<HaulScoutDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options, tenant);
        AppUser user = new() { Email = "ana@x.com", DisplayName = "Ana" };
        db.Organizations.Add(new Organization { Id = org, Name = "Overhaul Trading Company" });
        db.Users.Add(user);
        await db.SaveChangesAsync();
        return (db, org, user.Id);
    }

    private static OrdersController Controller(HaulScoutDbContext db, Guid org, Guid user) =>
        new(OrdersServiceFactory.Create(db, new StubCurrentUser(org, user)));

    [Fact]
    public async Task Every_line_carries_its_own_history_newest_first()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await NewDatabaseAsync();
        await using HaulScoutDbContext _ = db;
        (Order order, Sale[] sales) = await SeedAsync(db, org, user, "Lamp", "Chair", "Rug");

        OrderWorkspaceDto workspace = (await Controller(db, org, user).GetWorkspace(order.Id, CancellationToken.None)).Value!;

        Assert.Equal(order.Id, workspace.Order.Id);
        Assert.Equal(workspace.Order.Lines.Select(line => line.Sale!.Id), workspace.LineDetails.Select(line => line.SaleId));
        Assert.Equal(sales.Select(sale => sale.Id).Order(), workspace.LineDetails.Select(line => line.SaleId).Order());
        foreach (OrderLineWorkspaceDto line in workspace.LineDetails)
        {
            string title = sales.Single(sale => sale.Id == line.SaleId).InventoryItem!.Title;
            Assert.Equal([$"{title} refund 2", $"{title} refund 1"], line.Refunds.Select(refund => refund.Reason));
            Assert.Equal([$"{title} correction 2", $"{title} correction 1"], line.Corrections.Select(correction => correction.Reason));
            Assert.All(line.Refunds, refund => Assert.Equal("Ana", refund.RecordedBy));
            Assert.All(line.Corrections, correction => Assert.Equal("Ana", correction.CorrectedBy));
            Assert.Equal(title, Assert.Single(line.Returns).InventoryItemTitle);
        }
    }

    [Fact]
    public async Task It_says_what_the_single_reads_say()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await NewDatabaseAsync();
        await using HaulScoutDbContext _ = db;
        (Order order, Sale[] sales) = await SeedAsync(db, org, user, "Lamp");
        SalesController single = SalesControllerFactory.Create(db, new StubCurrentUser(org, user));

        OrderWorkspaceDto workspace = (await Controller(db, org, user).GetWorkspace(order.Id, CancellationToken.None)).Value!;

        OrderLineWorkspaceDto line = Assert.Single(workspace.LineDetails);
        Assert.Equivalent((await Controller(db, org, user).Get(order.Id, CancellationToken.None)).Value, workspace.Order, strict: true);
        ActionResult<IReadOnlyList<ReturnDto>> returns = await single.ListReturns(sales[0].Id, CancellationToken.None);
        Assert.Equal(returns.Value ?? Assert.IsAssignableFrom<ObjectResult>(returns.Result).Value, line.Returns);
        Assert.Equal((await single.ListRefunds(sales[0].Id, CancellationToken.None)).Value, line.Refunds);
        Assert.Equal((await single.ListCorrections(sales[0].Id, CancellationToken.None)).Value, line.Corrections);
    }

    [Fact]
    public async Task A_line_without_a_sale_has_no_history()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await NewDatabaseAsync();
        await using HaulScoutDbContext _ = db;
        InventoryItem item = new() { OrganizationId = org, Title = "Lamp" };
        Order order = new() { OrganizationId = org, OrderNumber = "SH-1" };
        order.Lines.Add(new OrderLine { OrganizationId = org, InventoryItemId = item.Id, TitleSnapshot = "Lamp" });
        db.AddRange(item, order);
        await db.SaveChangesAsync();

        OrderWorkspaceDto workspace = (await Controller(db, org, user).GetWorkspace(order.Id, CancellationToken.None)).Value!;

        Assert.Single(workspace.Order.Lines);
        Assert.Empty(workspace.LineDetails);
    }

    [Fact]
    public async Task Another_organization_s_order_and_an_unknown_one_are_both_not_found()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await NewDatabaseAsync();
        await using HaulScoutDbContext _ = db;
        (Order order, Sale[] _) = await SeedAsync(db, org, user, "Lamp");

        ProblemAssert.Missing(await Controller(db, org, user).GetWorkspace(Guid.NewGuid(), CancellationToken.None), "not_found");
        ProblemAssert.Missing(await Controller(db, Guid.NewGuid(), user).GetWorkspace(order.Id, CancellationToken.None), "not_found");
    }

    [Fact]
    public async Task History_recorded_under_another_organization_is_left_out()
    {
        (HaulScoutDbContext db, Guid org, Guid user) = await NewDatabaseAsync();
        await using HaulScoutDbContext _ = db;
        (Order order, Sale[] sales) = await SeedAsync(db, org, user, "Lamp");
        db.Refunds.Add(new Refund { OrganizationId = Guid.NewGuid(), SaleId = sales[0].Id, Reason = "Not ours", RecordedByUserId = user });
        await db.SaveChangesAsync();

        OrderWorkspaceDto workspace = (await Controller(db, org, user).GetWorkspace(order.Id, CancellationToken.None)).Value!;

        Assert.DoesNotContain(Assert.Single(workspace.LineDetails).Refunds, refund => refund.Reason == "Not ours");
    }
}
