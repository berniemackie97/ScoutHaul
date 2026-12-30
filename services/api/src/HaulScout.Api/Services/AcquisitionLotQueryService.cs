using Microsoft.EntityFrameworkCore;
using static HaulScout.Api.Helpers.StringHelpers;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Services;

/// <summary>Every read of an acquisition lot: the list, the paged table with its totals, spend per supplier, one lot.</summary>
public sealed class AcquisitionLotQueryService(HaulScoutDbContext db, ICurrentUserContext currentUser)
{
    public async Task<IReadOnlyList<AcquisitionLotDto>> ListAsync(CancellationToken cancellationToken)
    {
        List<AcquisitionLot> lots = await QueryLots()
            .OrderByDescending(item => item.PurchasedAt)
            .ThenByDescending(item => item.UpdatedAt)
            .Take(200)
            .ToListAsync(cancellationToken);

        return lots.Select(item => item.ToDto()).ToList();
    }

    /// <summary>
    /// A searchable, paged page of lots plus the money position across all of them. Summing <see cref="ListAsync"/>
    /// instead would stop covering the business at the two-hundred-and-first lot.
    /// </summary>
    public async Task<AcquisitionLotListDto> BrowseAsync(
        string? search,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 200);

        IQueryable<AcquisitionLot> matching = db.AcquisitionLots
            .Where(lot => lot.OrganizationId == currentUser.OrganizationId);

        if (!string.IsNullOrWhiteSpace(search))
        {
            // Lowered rather than ILike, matching the inventory store: the same query then runs on any
            // provider, which is what lets this be covered without standing up a database.
            string term = search.Trim().ToLowerInvariant();
            matching = matching.Where(lot =>
                lot.Name.ToLower().Contains(term)
                || (lot.SupplierName != null && lot.SupplierName.ToLower().Contains(term))
                || (lot.ExternalReference != null && lot.ExternalReference.ToLower().Contains(term)));
        }

        // The summary spans every lot, not the filtered page — "total purchase spend" means all of it.
        var totals = await db.AcquisitionLots
            .Where(lot => lot.OrganizationId == currentUser.OrganizationId)
            .GroupBy(lot => 1)
            .Select(group => new
            {
                Lots = group.Count(),
                Spend = group.Sum(lot => lot.PurchaseSubtotal + lot.ShippingCost + lot.TaxCost + lot.FeeCost + lot.OtherCost),
                Allocated = group.Sum(lot => lot.Items.Sum(item => (decimal?)item.AllocatedCost) ?? 0),
            })
            .SingleOrDefaultAsync(cancellationToken);

        AcquisitionLotSummaryDto summary = new(
            totals?.Lots ?? 0,
            totals?.Spend ?? 0,
            totals?.Allocated ?? 0,
            (totals?.Spend ?? 0) - (totals?.Allocated ?? 0));

        int total = await matching.CountAsync(cancellationToken);
        int pageCount = Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));

        List<AcquisitionLot> lots = await matching
            .Include(lot => lot.Items)
                .ThenInclude(item => item.InventoryItem)
            .OrderByDescending(lot => lot.PurchasedAt)
            .ThenByDescending(lot => lot.UpdatedAt)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(cancellationToken);

        return new AcquisitionLotListDto(
            lots.Select(lot => lot.ToDto()).ToList(), total, page, pageSize, pageCount, summary);
    }

    /// <summary>Spend per source, over every lot, added up by the database.</summary>
    public async Task<SupplierRollupListDto> SuppliersAsync(CancellationToken cancellationToken)
    {
        var rows = await db.AcquisitionLots
            .Where(lot => lot.OrganizationId == currentUser.OrganizationId)
            .GroupBy(lot => lot.SupplierName)
            .Select(group => new
            {
                Supplier = group.Key,
                Lots = group.Count(),
                Items = group.Sum(lot => lot.Items.Count),
                Spend = group.Sum(lot => lot.PurchaseSubtotal + lot.ShippingCost + lot.TaxCost + lot.FeeCost + lot.OtherCost),
                LastPurchase = group.Max(lot => lot.PurchasedAt),
            })
            .ToListAsync(cancellationToken);

        // Null and blank both mean "nobody wrote down where this came from", and they have to land in
        // the same bucket — grouped in SQL they do not, because "" and null are distinct keys there.
        List<SupplierRollupDto> suppliers = rows
            .GroupBy(row => TrimToNull(row.Supplier))
            .Select(group => new SupplierRollupDto(
                group.Key ?? "Unattributed",
                Attributed: group.Key is not null,
                group.Sum(row => row.Lots),
                group.Sum(row => row.Items),
                group.Sum(row => row.Spend),
                group.Max(row => row.LastPurchase)))
            .OrderByDescending(supplier => supplier.Spend)
            .ToList();

        return new SupplierRollupListDto(
            suppliers,
            suppliers.Sum(supplier => supplier.Lots),
            suppliers.Sum(supplier => supplier.Spend),
            suppliers.Count(supplier => supplier.Attributed));
    }

    public async Task<AcquisitionLotDto?> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        AcquisitionLot? lot = await QueryLots().SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        return lot?.ToDto();
    }

    private IQueryable<AcquisitionLot> QueryLots() =>
        db.AcquisitionLots
            .Include(item => item.Items)
                .ThenInclude(item => item.InventoryItem)
            .Where(item => item.OrganizationId == currentUser.OrganizationId);
}
