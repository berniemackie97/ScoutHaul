using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

public sealed record ChannelCategoryVelocity(
    string Category,
    string Platform,
    int SoldCount,
    double AverageDaysToSell,
    decimal AverageNetProfit);

/// <summary>Projected quality metrics without RawJson payload bloat.</summary>
public sealed record ListingQualitySignal(
    string Platform,
    string ExternalListingId,
    decimal? DailyImpressions,
    decimal? ClickThroughRate,
    decimal? SalesConversionRate,
    string? Action,
    string? RecommendedItemSpecificsToAdd);

public interface IInventoryEvaluationStore
{
    Task<InventoryEvaluationPolicy?> FindPolicyAsync(Guid organizationId, CancellationToken cancellationToken);

    void AddPolicy(InventoryEvaluationPolicy policy);

    Task<IReadOnlyList<ChannelAccount>> ListActiveExternalAccountsAsync(Guid organizationId, CancellationToken cancellationToken);

    Task<IReadOnlyList<InventoryItem>> ListActiveInventoryAsync(Guid organizationId, int maxItems, CancellationToken cancellationToken);

    Task<InventoryItem?> FindInventoryItemAsync(Guid organizationId, Guid itemId, CancellationToken cancellationToken);

    Task<IReadOnlyList<InventoryItem>> FindInventoryItemsWithObservationsAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken);

    Task<IReadOnlyList<MarketAnalysis>> ListLatestAnalysesAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken);

    Task<IReadOnlyList<ListingQualitySignal>> ListLatestQualitySignalsAsync(Guid organizationId, IReadOnlyCollection<string> externalListingIds, CancellationToken cancellationToken);

    Task<IReadOnlyList<ChannelCategoryVelocity>> ListCategoryVelocitiesAsync(Guid organizationId, DateTimeOffset since, CancellationToken cancellationToken);

    Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ListingTask>> ListRecentTasksAsync(Guid organizationId, DateTimeOffset since, int maxCount, CancellationToken cancellationToken);

    Task<IReadOnlyList<ListingTask>> ListRecentTasksForItemsAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, DateTimeOffset since, CancellationToken cancellationToken);

    Task<IReadOnlyList<InventoryRecommendation>> ListRecommendationsAsync(Guid organizationId, bool trackChanges, CancellationToken cancellationToken);

    Task<IReadOnlyList<InventoryRecommendation>> ListPendingRecommendationsForItemAsync(Guid organizationId, Guid itemId, DateTimeOffset now, CancellationToken cancellationToken);

    Task<IReadOnlyList<InventoryRecommendation>> FindRecommendationsByIdsAsync(Guid organizationId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);

    Task<InventoryRecommendation?> FindRecommendationAsync(Guid organizationId, Guid recommendationId, CancellationToken cancellationToken);

    void AddRecommendation(InventoryRecommendation recommendation);

    Task SaveChangesAsync(CancellationToken cancellationToken);
}
