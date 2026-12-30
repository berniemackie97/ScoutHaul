using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

/// <summary>
/// Reading inventory. The paging rules, the sort whitelist and the summary arithmetic are decisions, so they live here;
/// turning a filter into SQL is a mechanism, so it lives behind <see cref="IInventoryStore"/>.
/// </summary>
public sealed class InventoryQueryService(IInventoryStore inventory, ICurrentUserContext currentUser)
{
    private const int ListLimit = 200;
    private const int MaxPageSize = 100;
    private const int MaxBatchSize = 100;

    public async Task<InventoryItemDto?> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        InventoryItem? item = await inventory.FindDetailAsync(currentUser.OrganizationId, id, cancellationToken);
        return item?.ToDto();
    }

    /// <summary>The items asked for, in the order asked. Ids that match nothing here are left out.</summary>
    public async Task<AppResult<IReadOnlyList<InventoryItemDto>>> GetManyAsync(BatchInventoryRequest request, CancellationToken cancellationToken)
    {
        Guid[] ids = (request.Ids ?? []).Distinct().ToArray();
        if (ids.Length > MaxBatchSize)
        {
            return AppResult<IReadOnlyList<InventoryItemDto>>.Validation($"Ask for at most {MaxBatchSize} items at a time.");
        }

        if (ids.Length == 0)
        {
            return AppResult<IReadOnlyList<InventoryItemDto>>.Ok([]);
        }

        Dictionary<Guid, InventoryItem> found = (await inventory.ListDetailsAsync(currentUser.OrganizationId, ids, cancellationToken))
            .ToDictionary(item => item.Id);
        return AppResult<IReadOnlyList<InventoryItemDto>>.Ok(ids.Where(found.ContainsKey).Select(id => found[id].ToDto()).ToArray());
    }

    public async Task<IReadOnlyList<InventoryItemDto>> ListAsync(
        InventoryStatus? status,
        InventoryLifecycleGroup? lifecycle,
        bool includeArchived,
        CancellationToken cancellationToken)
    {
        InventoryFilter filter = new(status, lifecycle, includeArchived);
        IReadOnlyList<InventoryItem> items = await inventory.ListAsync(
            currentUser.OrganizationId, filter, ListLimit, cancellationToken);

        return items.Select(item => item.ToDto()).ToArray();
    }

    public async Task<InventoryListDto> BrowseAsync(
        InventoryStatus? status,
        InventoryLifecycleGroup? lifecycle,
        bool includeArchived,
        string? search,
        InventoryAttention? attention,
        string? sort,
        bool desc,
        int page,
        int pageSize,
        InventoryOwnershipType? ownership,
        bool needsBenchWork,
        bool lotCandidates,
        CancellationToken cancellationToken)
    {
        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);

        InventoryFilter filter = new(status, lifecycle, includeArchived, TrimToNull(search), attention, ownership, needsBenchWork, lotCandidates);
        Guid organizationId = currentUser.OrganizationId;

        IReadOnlyList<InventoryScalars> scalars = await inventory.ListScalarsAsync(organizationId, filter, cancellationToken);
        InventorySummaryDto summary = Summarize(scalars);

        IReadOnlyList<InventoryItem> pageItems = await inventory.BrowseAsync(
            organizationId, filter, ToSort(sort, desc), (page - 1) * pageSize, pageSize, cancellationToken);

        int total = scalars.Count;
        int pageCount = Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));

        IReadOnlyList<InventoryRowFacts> facts = await inventory.RowFactsAsync(
            organizationId, pageItems.Select(item => item.Id).ToArray(), cancellationToken);

        // Tab counts ignore the group and stage being shown, so every tab says what it holds.
        IReadOnlyDictionary<InventoryStatus, int> byStatus = filter.Lifecycle is null && filter.Status is null
            ? scalars.CountBy(item => item.Status).ToDictionary()
            : await inventory.CountByStatusAsync(organizationId, filter with { Lifecycle = null, Status = null }, cancellationToken);
        IReadOnlyList<InventoryLifecycleCountDto> lifecycleCounts = Enum.GetValues<InventoryLifecycleGroup>()
            .Select(group => new InventoryLifecycleCountDto(group, byStatus.Where(entry => InventoryLifecycle.Group(entry.Key) == group).Sum(entry => entry.Value)))
            .ToArray();

        return new InventoryListDto(
            pageItems.Select(item => item.ToDto()).ToList(),
            total,
            page,
            pageSize,
            pageCount,
            summary,
            facts.Select(ToDto).ToArray(),
            lifecycleCounts);
    }

    private static InventoryRowFactsDto ToDto(InventoryRowFacts facts) => new(
        facts.InventoryItemId,
        facts.AcquiredAt,
        facts.Channels.Select(channel => new InventoryChannelPresenceDto(channel.Platform, channel.Status, channel.Price, channel.Url)).ToArray(),
        facts.Sale?.Platform,
        facts.Sale?.SoldPrice,
        facts.Sale?.NetProfit,
        facts.Sale?.SoldAt,
        facts.Sale?.OrderId);

    /// <summary>
    /// The browse summary for a filter, without fetching a page of items to go with it.
    ///
    /// For callers that show the figures and link to the list — the home console — so what they show
    /// is the same computation the list's own summary cards run.
    /// </summary>
    public async Task<InventorySummaryDto> SummaryAsync(InventoryFilter filter, CancellationToken cancellationToken) =>
        Summarize(await inventory.ListScalarsAsync(currentUser.OrganizationId, filter, cancellationToken));

    /// <summary>How many items match a filter — the browse list's own count, for anything that links to it.</summary>
    public Task<int> CountAsync(InventoryFilter filter, CancellationToken cancellationToken) =>
        inventory.CountAsync(currentUser.OrganizationId, filter, cancellationToken);

    /// <summary>The summary spans every match, not just the page being shown — so it is computed from the filtered
    /// set's figures rather than from <c>pageItems</c>.</summary>
    private static InventorySummaryDto Summarize(IReadOnlyList<InventoryScalars> scalars) => new(
        scalars.Count,
        scalars.Count(item => InventoryLifecycle.Group(item.Status) == InventoryLifecycleGroup.Active),
        scalars.Count(item => item.Status is InventoryStatus.ReadyToList or InventoryStatus.Listed),
        scalars.Count(item => InventoryLifecycle.IsSold(item.Status)),
        scalars.Sum(item => item.PurchasePrice ?? 0),
        scalars.Sum(item => item.EstimatedSalePrice ?? item.SellerAskingPrice ?? 0),
        scalars.Sum(item => item.SellerAskingPrice ?? 0),
        scalars.Count(item => InventoryBenchWork.IsQueued(item.FunctionalStatus, item.OwnershipType)),
        scalars.Count(item => item.OwnershipType == InventoryOwnershipType.CustomerRepair),
        scalars.Count(item => item.FunctionalStatus == InventoryFunctionalStatus.NonFunctional));

    /// <summary>An unrecognised sort key falls back to most-recently-updated rather than failing — and, because the
    /// result is a closed enum, a caller's string can never reach the database as a column name.</summary>
    private static InventorySort ToSort(string? sort, bool desc) => new(
        sort?.ToLowerInvariant() switch
        {
            "title" => InventorySortField.Title,
            "purchaseprice" => InventorySortField.PurchasePrice,
            "estimatedsaleprice" => InventorySortField.EstimatedSalePrice,
            "createdat" => InventorySortField.CreatedAt,
            "acquiredat" => InventorySortField.AcquiredAt,
            _ => InventorySortField.UpdatedAt,
        },
        desc);

    private static string? TrimToNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
