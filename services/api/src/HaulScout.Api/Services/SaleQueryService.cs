using Microsoft.EntityFrameworkCore;
using static HaulScout.Api.Helpers.StringHelpers;
using HaulScout.Api.Mapping;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Application.Services;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Domain.Services;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Services;

/// <summary>
/// Every read of a sale: the plain list, the searchable/paged finance table with its P&amp;L summary, a single sale,
/// its realized profit, shipment, corrections, and refunds. Reads stay separate from the write workflows so the
/// controller has no reason to hold a DbContext.
/// </summary>
public sealed class SaleQueryService(HaulScoutDbContext db, ICurrentUserContext currentUser)
{
    private IQueryable<Sale> Scoped() => db.Sales
        .Include(item => item.InventoryItem)
        .Include(item => item.Order)
        .Include(item => item.Refunds)
        .Where(item => item.OrganizationId == currentUser.OrganizationId);

    public async Task<IReadOnlyList<SaleDto>> ListAsync(SaleStatus? status, CancellationToken cancellationToken)
    {
        IQueryable<Sale> query = Scoped();
        if (status.HasValue)
        {
            query = query.Where(item => item.Status == status.Value);
        }

        List<Sale> sales = await query
            .OrderByDescending(item => item.SoldAt)
            .Take(200)
            .ToListAsync(cancellationToken);
        return sales.Select(item => item.ToDto()).ToList();
    }

    /// <summary>Searchable, sortable, paged sales for the finance table, plus the P&amp;L summary over the whole
    /// filtered set (so the KPIs stay correct while the table pages).</summary>
    public async Task<SaleListDto> BrowseAsync(
        SaleStatus? status,
        string? search,
        string? sort,
        bool desc,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);

        IQueryable<Sale> query = Scoped();
        if (status.HasValue)
        {
            query = query.Where(item => item.Status == status.Value);
        }

        string? term = TrimToNull(search)?.ToLower();
        if (term is not null)
        {
            query = query.Where(item =>
                (item.InventoryItem != null && item.InventoryItem.Title.ToLower().Contains(term))
                || item.Platform.ToLower().Contains(term)
                || (item.Order != null && item.Order.ExternalOrderId != null && item.Order.ExternalOrderId.ToLower().Contains(term))
                || (item.Order != null && item.Order.TrackingNumber != null && item.Order.TrackingNumber.ToLower().Contains(term))
                || (item.GroupOrderReference != null && item.GroupOrderReference.ToLower().Contains(term)));
        }

        int total = await query.CountAsync(cancellationToken);
        SalesSummaryDto summary = await SummarizeAsync(query, cancellationToken);

        IOrderedQueryable<Sale> ordered = sort?.ToLowerInvariant() switch
        {
            "netprofit" => desc ? query.OrderByDescending(item => item.NetProfit) : query.OrderBy(item => item.NetProfit),
            "soldprice" => desc ? query.OrderByDescending(item => item.SoldPrice) : query.OrderBy(item => item.SoldPrice),
            "item" => desc ? query.OrderByDescending(item => item.InventoryItem!.Title) : query.OrderBy(item => item.InventoryItem!.Title),
            _ => desc ? query.OrderByDescending(item => item.SoldAt) : query.OrderBy(item => item.SoldAt),
        };

        // The id tiebreak keeps equal sort keys in one order, so paging never repeats or skips a sale.
        List<Sale> sales = await ordered
            .ThenBy(item => item.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .AsNoTracking()
            .ToListAsync(cancellationToken);
        int pageCount = (int)Math.Ceiling(total / (double)pageSize);
        return new SaleListDto(sales.ConvertAll(item => item.ToDto()), total, page, pageSize, Math.Max(1, pageCount), summary);
    }

    /// <summary>The P&amp;L over a filtered set, added up by the database. Only realized sales count — a cancelled row is
    /// not revenue.</summary>
    private static async Task<SalesSummaryDto> SummarizeAsync(IQueryable<Sale> filtered, CancellationToken cancellationToken)
    {
        SaleStatus[] realizedStatuses = Enum.GetValues<SaleStatus>().Where(SaleWorkflow.IsRealized).ToArray();
        IQueryable<Sale> realized = filtered.Where(item => realizedStatuses.Contains(item.Status));

        // Grouped by who remits the tax because that decides whether it is owed; there are at most two rows.
        var totals = await realized
            .GroupBy(item => item.TaxRemittedByPlatform)
            .Select(group => new
            {
                RemittedByPlatform = group.Key,
                Count = group.Count(),
                ItemSales = group.Sum(item => item.SoldPrice),
                BuyerShipping = group.Sum(item => item.ShippingCharged),
                TaxCollected = group.Sum(item => item.SalesTaxCollected),
                TaxCharged = group.Sum(item => item.SalesTaxCollected > 0 ? item.SalesTaxCollected : 0),
                PlatformFees = group.Sum(item => item.PlatformFees),
                PaymentFees = group.Sum(item => item.PaymentFees),
                ShippingLabels = group.Sum(item => item.ShippingCost),
                SuppliesAndOther = group.Sum(item => item.SuppliesCost + item.OtherCosts),
                CostOfGoods = group.Sum(item => item.CostOfGoods),
                NetProfit = group.Sum(item => item.NetProfit),
            })
            .ToListAsync(cancellationToken);
        decimal refunded = await realized
            .SelectMany(item => item.Refunds)
            .SumAsync(refund => refund.ItemAmount + refund.ShippingRefunded, cancellationToken);

        decimal itemSales = totals.Sum(row => row.ItemSales);
        decimal buyerShipping = totals.Sum(row => row.BuyerShipping);
        decimal taxCollected = totals.Sum(row => row.TaxCollected);
        decimal platformFees = totals.Sum(row => row.PlatformFees);
        decimal paymentFees = totals.Sum(row => row.PaymentFees);
        decimal shippingLabels = totals.Sum(row => row.ShippingLabels);
        decimal suppliesAndOther = totals.Sum(row => row.SuppliesAndOther);
        decimal sellingCosts = platformFees + paymentFees + shippingLabels + suppliesAndOther;
        return new(
            totals.Sum(row => row.Count),
            itemSales,
            buyerShipping,
            taxCollected,
            itemSales + buyerShipping + taxCollected,
            platformFees,
            paymentFees,
            shippingLabels,
            suppliesAndOther,
            sellingCosts,
            itemSales + buyerShipping - sellingCosts,
            totals.Sum(row => row.CostOfGoods),
            totals.Sum(row => row.NetProfit),
            totals.Sum(row => ResaleFinancialCalculator.SalesTaxOwed(row.TaxCharged, row.RemittedByPlatform)),
            refunded);
    }

    /// <summary>Every sale of one item, newest first — an item can sell, come back, and sell again.</summary>
    public async Task<IReadOnlyList<SaleDto>> ForItemAsync(Guid inventoryItemId, CancellationToken cancellationToken)
    {
        List<Sale> sales = await Scoped()
            .Where(item => item.InventoryItemId == inventoryItemId)
            .OrderByDescending(item => item.SoldAt)
            .ToListAsync(cancellationToken);
        return sales.Select(item => item.ToDto()).ToList();
    }

    public async Task<AppResult<SaleDto>> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        Sale? sale = await Scoped().SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        return sale is null ? AppResult<SaleDto>.NotFound() : AppResult<SaleDto>.Ok(sale.ToDto());
    }

    public async Task<AppResult<RealizedProfitDto>> GetProfitAsync(Guid id, CancellationToken cancellationToken)
    {
        Sale? sale = await db.Sales
            .Include(item => item.InventoryItem)
            .SingleOrDefaultAsync(item => item.Id == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
        if (sale is null)
        {
            return AppResult<RealizedProfitDto>.NotFound();
        }

        RealizedSaleFinancials financials = ResaleFinancialCalculator.CalculateRealizedSale(
            sale.SoldPrice,
            sale.ShippingCharged,
            sale.CostOfGoods,
            sale.PlatformFees,
            sale.PaymentFees,
            sale.ShippingCost,
            sale.SuppliesCost,
            sale.OtherCosts);

        return AppResult<RealizedProfitDto>.Ok(new RealizedProfitDto(
            sale.Id,
            financials.SoldPrice,
            financials.ShippingCharged,
            financials.SalesRevenue,
            financials.PurchaseCost,
            financials.SellingCosts,
            financials.TotalFeesAndCosts,
            financials.MarketplaceNetBeforeCogs,
            ResaleFinancialCalculator.SalesTaxOwed(sale.SalesTaxCollected, sale.TaxRemittedByPlatform),
            financials.NetProfit,
            financials.RoiPercent,
            financials.MarginPercent));
    }

    public async Task<AppResult<SaleShipmentDto>> GetShipmentAsync(Guid id, CancellationToken cancellationToken)
    {
        if (!await SaleExistsAsync(id, cancellationToken))
        {
            return AppResult<SaleShipmentDto>.NotFound();
        }

        Shipment? shipment = await db.Shipments
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.SaleId == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
        return shipment is null ? AppResult<SaleShipmentDto>.NotFound() : AppResult<SaleShipmentDto>.Ok(shipment.ToDto());
    }

    public async Task<AppResult<IReadOnlyList<SaleCorrectionDto>>> ListCorrectionsAsync(Guid id, CancellationToken cancellationToken)
    {
        if (!await SaleExistsAsync(id, cancellationToken))
        {
            return AppResult<IReadOnlyList<SaleCorrectionDto>>.NotFound();
        }

        List<SaleCorrection> corrections = await db.SaleCorrections
            .Include(item => item.CorrectedByUser)
            .Where(item => item.SaleId == id && item.OrganizationId == currentUser.OrganizationId)
            .OrderByDescending(item => item.Version)
            .ToListAsync(cancellationToken);
        return AppResult<IReadOnlyList<SaleCorrectionDto>>.Ok(corrections.Select(item => item.ToDto()).ToList());
    }

    public async Task<AppResult<IReadOnlyList<RefundDto>>> ListRefundsAsync(Guid id, CancellationToken cancellationToken)
    {
        if (!await SaleExistsAsync(id, cancellationToken))
        {
            return AppResult<IReadOnlyList<RefundDto>>.NotFound();
        }

        List<Refund> refunds = await db.Refunds
            .Include(item => item.RecordedByUser)
            .Where(item => item.SaleId == id && item.OrganizationId == currentUser.OrganizationId)
            .OrderByDescending(item => item.RefundedAt)
            .ToListAsync(cancellationToken);
        return AppResult<IReadOnlyList<RefundDto>>.Ok(refunds.Select(item => item.ToDto()).ToList());
    }

    /// <summary>Returns, refunds and corrections of several sales: one query for each kind, however many sales.</summary>
    public async Task<IReadOnlyList<OrderLineWorkspaceDto>> HistoriesAsync(IReadOnlyCollection<Guid> saleIds, CancellationToken cancellationToken)
    {
        if (saleIds.Count == 0)
        {
            return [];
        }

        ILookup<Guid, ReturnDto> returns = (await db.Returns
            .AsNoTracking()
            .Include(item => item.Sale).ThenInclude(sale => sale!.InventoryItem)
            .Where(item => saleIds.Contains(item.SaleId) && item.OrganizationId == currentUser.OrganizationId)
            .OrderByDescending(item => item.RequestedAt)
            .ToListAsync(cancellationToken))
            .ToLookup(item => item.SaleId, item => item.ToDto());
        ILookup<Guid, RefundDto> refunds = (await db.Refunds
            .AsNoTracking()
            .Include(item => item.RecordedByUser)
            .Where(item => saleIds.Contains(item.SaleId) && item.OrganizationId == currentUser.OrganizationId)
            .OrderByDescending(item => item.RefundedAt)
            .ToListAsync(cancellationToken))
            .ToLookup(item => item.SaleId, item => item.ToDto());
        ILookup<Guid, SaleCorrectionDto> corrections = (await db.SaleCorrections
            .AsNoTracking()
            .Include(item => item.CorrectedByUser)
            .Where(item => saleIds.Contains(item.SaleId) && item.OrganizationId == currentUser.OrganizationId)
            .OrderByDescending(item => item.Version)
            .ToListAsync(cancellationToken))
            .ToLookup(item => item.SaleId, item => item.ToDto());

        return saleIds
            .Select(id => new OrderLineWorkspaceDto(id, returns[id].ToArray(), refunds[id].ToArray(), corrections[id].ToArray()))
            .ToArray();
    }

    private Task<bool> SaleExistsAsync(Guid id, CancellationToken cancellationToken) =>
        db.Sales.AnyAsync(item => item.Id == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
}
