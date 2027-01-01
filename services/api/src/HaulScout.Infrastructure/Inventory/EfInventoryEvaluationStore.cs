using Microsoft.EntityFrameworkCore;
using HaulScout.Application.Inventory;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Infrastructure.Inventory;

public sealed class EfInventoryEvaluationStore(HaulScoutDbContext db) : IInventoryEvaluationStore
{
    public Task<InventoryEvaluationPolicy?> FindPolicyAsync(Guid organizationId, CancellationToken cancellationToken) =>
        db.InventoryEvaluationPolicies
            .SingleOrDefaultAsync(policy => policy.OrganizationId == organizationId, cancellationToken);

    public void AddPolicy(InventoryEvaluationPolicy policy) => db.InventoryEvaluationPolicies.Add(policy);

    public async Task<IReadOnlyList<ChannelAccount>> ListActiveExternalAccountsAsync(Guid organizationId, CancellationToken cancellationToken) =>
        await db.ChannelAccounts.AsNoTracking()
            .Where(account => account.OrganizationId == organizationId && account.IsActive && !account.IsNativelySynced)
            .OrderBy(account => account.Channel).ThenBy(account => account.DisplayName)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<InventoryItem>> ListActiveInventoryAsync(Guid organizationId, int maxItems, CancellationToken cancellationToken) =>
        await db.InventoryItems.AsNoTracking()
            .Include(item => item.Photos)
            .Include(item => item.ChannelListings).ThenInclude(listing => listing.ChannelAccount)
            .Include(item => item.MarketObservations)
            .AsSplitQuery()
            .Where(item => item.OrganizationId == organizationId
                && !item.IsArchived
                && (item.Status == InventoryStatus.Listed || item.Status == InventoryStatus.ReadyToList))
            .OrderBy(item => item.ListedAt ?? item.CreatedAt)
            .Take(maxItems)
            .ToListAsync(cancellationToken);

    public Task<InventoryItem?> FindInventoryItemAsync(Guid organizationId, Guid itemId, CancellationToken cancellationToken) =>
        db.InventoryItems.AsNoTracking()
            .Include(item => item.Photos)
            .Include(item => item.ChannelListings).ThenInclude(listing => listing.ChannelAccount)
            .Include(item => item.MarketObservations)
            .AsSplitQuery()
            .SingleOrDefaultAsync(item => item.OrganizationId == organizationId && item.Id == itemId, cancellationToken);

    public async Task<IReadOnlyList<InventoryItem>> FindInventoryItemsWithObservationsAsync(
        Guid organizationId,
        IReadOnlyCollection<Guid> itemIds,
        CancellationToken cancellationToken)
    {
        if (itemIds.Count == 0) return [];
        return await db.InventoryItems.AsNoTracking()
            .Include(item => item.Photos)
            .Include(item => item.ChannelListings).ThenInclude(listing => listing.ChannelAccount)
            .Include(item => item.MarketObservations)
            .AsSplitQuery()
            .Where(item => item.OrganizationId == organizationId && itemIds.Contains(item.Id))
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<MarketAnalysis>> ListLatestAnalysesAsync(
        Guid organizationId,
        IReadOnlyCollection<Guid> itemIds,
        CancellationToken cancellationToken)
    {
        if (itemIds.Count == 0) return [];
        List<MarketAnalysis> rows = await db.MarketAnalyses.AsNoTracking()
            .Where(analysis => analysis.OrganizationId == organizationId
                && analysis.InventoryItemId != null
                && itemIds.Contains(analysis.InventoryItemId.Value))
            .OrderByDescending(analysis => analysis.CreatedAt)
            .ToListAsync(cancellationToken);

        return rows
            .GroupBy(analysis => analysis.InventoryItemId!.Value)
            .Select(group => group.First())
            .ToList();
    }

    public async Task<IReadOnlyList<ListingQualitySignal>> ListLatestQualitySignalsAsync(
        Guid organizationId,
        IReadOnlyCollection<string> externalListingIds,
        CancellationToken cancellationToken)
    {
        if (externalListingIds.Count == 0) return [];
        var rows = await db.PlatformListingQualitySnapshots.AsNoTracking()
            .Where(snapshot => snapshot.OrganizationId == organizationId
                && externalListingIds.Contains(snapshot.ExternalListingId))
            .OrderByDescending(snapshot => snapshot.ReportGeneratedAt)
            .Select(snapshot => new
            {
                snapshot.Platform,
                snapshot.ExternalListingId,
                snapshot.DailyImpressions,
                snapshot.ClickThroughRate,
                snapshot.SalesConversionRate,
                snapshot.Action,
                snapshot.RecommendedItemSpecificsToAdd,
            })
            .ToListAsync(cancellationToken);

        return rows
            .GroupBy(s => $"{s.Platform.ToLowerInvariant()}:{s.ExternalListingId}")
            .Select(group =>
            {
                var first = group.First();
                return new ListingQualitySignal(
                    first.Platform,
                    first.ExternalListingId,
                    first.DailyImpressions,
                    first.ClickThroughRate,
                    first.SalesConversionRate,
                    first.Action,
                    first.RecommendedItemSpecificsToAdd);
            })
            .ToList();
    }

    public async Task<IReadOnlyList<ChannelCategoryVelocity>> ListCategoryVelocitiesAsync(
        Guid organizationId,
        DateTimeOffset since,
        CancellationToken cancellationToken)
    {
        var sales = await db.Sales.AsNoTracking()
            .Where(sale => sale.OrganizationId == organizationId
                && sale.Status != SaleStatus.Cancelled
                && sale.SoldAt >= since
                && sale.InventoryItem != null
                && sale.InventoryItem.Category != null)
            .Select(sale => new
            {
                Category = sale.InventoryItem!.Category!,
                sale.Platform,
                sale.SoldAt,
                ListedAt = sale.InventoryItem.ListedAt ?? sale.InventoryItem.CreatedAt,
                sale.NetProfit,
            })
            .ToListAsync(cancellationToken);

        return sales
            .GroupBy(s => (Category: s.Category.Trim(), Platform: s.Platform.Trim()),
                new CaseInsensitivePairComparer())
            .Select(group => new ChannelCategoryVelocity(
                group.Key.Category,
                group.Key.Platform,
                group.Count(),
                Math.Round(group.Average(s => Math.Max(0, (s.SoldAt - s.ListedAt).TotalDays)), 1),
                Math.Round(group.Average(s => s.NetProfit), 2)))
            .ToList();
    }

    public async Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken) =>
        await db.ListingTasks.AsNoTracking()
            .Include(task => task.InventoryItem)
            .Include(task => task.ChannelAccount)
            .Where(task => task.OrganizationId == organizationId
                && (task.Status == ListingTaskStatus.Approved || task.Status == ListingTaskStatus.Open))
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ListingTask>> ListRecentTasksAsync(
        Guid organizationId,
        DateTimeOffset since,
        int maxCount,
        CancellationToken cancellationToken) =>
        await db.ListingTasks.AsNoTracking()
            .Include(task => task.InventoryItem)
            .Include(task => task.ChannelAccount)
            .Where(task => task.OrganizationId == organizationId && task.ApprovedAt >= since)
            .OrderByDescending(task => task.ApprovedAt)
            .Take(maxCount)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ListingTask>> ListRecentTasksForItemsAsync(
        Guid organizationId,
        IReadOnlyCollection<Guid> itemIds,
        DateTimeOffset since,
        CancellationToken cancellationToken)
    {
        if (itemIds.Count == 0) return [];
        return await db.ListingTasks.AsNoTracking()
            .Where(task => task.OrganizationId == organizationId
                && itemIds.Contains(task.InventoryItemId)
                && task.ApprovedAt >= since)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<InventoryRecommendation>> ListRecommendationsAsync(
        Guid organizationId,
        bool trackChanges,
        CancellationToken cancellationToken)
    {
        IQueryable<InventoryRecommendation> query = db.InventoryRecommendations
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.Photos)
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.MarketObservations)
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.ChannelListings)
            .Include(rec => rec.ChannelAccount)
            .AsSplitQuery()
            .Where(rec => rec.OrganizationId == organizationId);

        if (!trackChanges)
        {
            query = query.AsNoTracking()
                .Where(rec => rec.Status == RecommendationStatus.PendingReview || rec.Status == RecommendationStatus.Snoozed);
        }

        return await query
            .OrderByDescending(rec => rec.CreatedAt)
            .Take(400)
            .ToListAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<InventoryRecommendation>> ListPendingRecommendationsForItemAsync(
        Guid organizationId,
        Guid itemId,
        DateTimeOffset now,
        CancellationToken cancellationToken) =>
        await db.InventoryRecommendations.AsNoTracking()
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.Photos)
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.MarketObservations)
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.ChannelListings)
            .Include(rec => rec.ChannelAccount)
            .AsSplitQuery()
            .Where(rec => rec.OrganizationId == organizationId
                && rec.InventoryItemId == itemId
                && (rec.Status == RecommendationStatus.PendingReview
                    || (rec.Status == RecommendationStatus.Snoozed && rec.SnoozedUntil <= now)))
            .OrderByDescending(rec => rec.ConfidenceScore)
            .ThenByDescending(rec => rec.CreatedAt)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<InventoryRecommendation>> FindRecommendationsByIdsAsync(
        Guid organizationId,
        IReadOnlyCollection<Guid> ids,
        CancellationToken cancellationToken) =>
        ids.Count == 0
            ? []
            : await db.InventoryRecommendations
                .Include(rec => rec.InventoryItem).ThenInclude(item => item!.ChannelListings)
                .Include(rec => rec.ChannelAccount)
                .Where(rec => rec.OrganizationId == organizationId && ids.Contains(rec.Id))
                .ToListAsync(cancellationToken);

    public Task<InventoryRecommendation?> FindRecommendationAsync(
        Guid organizationId,
        Guid recommendationId,
        CancellationToken cancellationToken) =>
        db.InventoryRecommendations
            .Include(rec => rec.InventoryItem).ThenInclude(item => item!.ChannelListings)
            .Include(rec => rec.ChannelAccount)
            .SingleOrDefaultAsync(rec => rec.OrganizationId == organizationId && rec.Id == recommendationId, cancellationToken);

    public void AddRecommendation(InventoryRecommendation recommendation) => db.InventoryRecommendations.Add(recommendation);

    public Task SaveChangesAsync(CancellationToken cancellationToken) => db.SaveChangesAsync(cancellationToken);

    private sealed class CaseInsensitivePairComparer : IEqualityComparer<(string Category, string Platform)>
    {
        public bool Equals((string Category, string Platform) x, (string Category, string Platform) y) =>
            string.Equals(x.Category, y.Category, StringComparison.OrdinalIgnoreCase)
            && string.Equals(x.Platform, y.Platform, StringComparison.OrdinalIgnoreCase);

        public int GetHashCode((string Category, string Platform) obj) =>
            HashCode.Combine(
                StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Category),
                StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Platform));
    }
}
