using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using static HaulScout.Api.Helpers.StringHelpers;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Sales;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Services;

/// <summary>
/// Every write to an acquisition lot. A lot's landed cost is its items' cost basis, so each write re-allocates it and
/// carries the result to purchase expenses, the budget and sales already recorded.
/// </summary>
public sealed class AcquisitionLotWorkflowService(HaulScoutDbContext db, ICurrentUserContext currentUser)
{
    private const string LotChanged = "This lot changed since you opened it. Reload to see the latest.";
    private const string ItemTakenMeanwhile = "One of these items was just added to another lot. Reload to see where it went.";
    private const string ChangedWhileSaving = "This lot or one of its items changed while you were saving. Reload to see the latest.";
    private const int AttemptsToAdd = 5;

    public async Task<AppResult<AcquisitionLotDto>> CreateAsync(UpsertAcquisitionLotRequest request, CancellationToken cancellationToken)
    {
        try
        {
            return await UpsertAsync(existingLotId: null, request, cancellationToken);
        }
        catch (DbUpdateException exception) when (InAnotherLot(exception))
        {
            return AppResult<AcquisitionLotDto>.Conflict(ItemTakenMeanwhile);
        }
    }

    public async Task<AppResult<AcquisitionLotDto>> UpdateAsync(Guid id, UpsertAcquisitionLotRequest request, CancellationToken cancellationToken)
    {
        try
        {
            return await UpsertAsync(id, request, cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            return AppResult<AcquisitionLotDto>.Conflict(LotChanged);
        }
        catch (Exception exception) when (LostRaceForLot(exception))
        {
            // Another save to this lot re-inserting the same item, another lot taking it, or the two deadlocking: reload.
            return AppResult<AcquisitionLotDto>.Conflict(ChangedWhileSaving);
        }
    }

    /// <summary>
    /// Adds to a lot: new draft items created inside it, existing items attached to it, or both — then re-allocates
    /// landed cost across everything it holds. The merge happens here, against the lot as it is when the request lands,
    /// so nothing another person added in the meantime is dropped.
    /// </summary>
    public async Task<AppResult<AcquisitionLotDto>> AddItemsAsync(Guid id, AddLotItemsRequest request, CancellationToken cancellationToken)
    {
        IReadOnlyList<NewLotItemDto> newItems = request.Items ?? [];
        IReadOnlyList<Guid> attach = request.AttachInventoryItemIds ?? [];
        if (newItems.Count == 0 && attach.Count == 0)
        {
            return AppResult<AcquisitionLotDto>.Validation("Provide at least one item to add to the lot.");
        }

        if (newItems.Any(item => string.IsNullOrWhiteSpace(item.Title)))
        {
            return AppResult<AcquisitionLotDto>.Validation("Every new lot item needs a title.");
        }

        for (int attempt = 1; ; attempt++)
        {
            try
            {
                return await AddItemsOnceAsync(id, newItems, attach, cancellationToken);
            }
            catch (Exception exception) when (attempt < AttemptsToAdd && LostRaceForLot(exception))
            {
                // Another save to this lot landed first. Adding is safe to repeat against the lot as it now is; an item
                // another lot has taken is then refused by name before anything is written.
                db.ChangeTracker.Clear();
            }
            catch (Exception exception) when (LostRaceForLot(exception))
            {
                return AppResult<AcquisitionLotDto>.Conflict(ChangedWhileSaving);
            }
        }
    }

    private async Task<AppResult<AcquisitionLotDto>> AddItemsOnceAsync(
        Guid id,
        IReadOnlyList<NewLotItemDto> newItems,
        IReadOnlyList<Guid> attach,
        CancellationToken cancellationToken)
    {
        AcquisitionLot? lot = await db.AcquisitionLots
            .Include(item => item.Items)
            .SingleOrDefaultAsync(item => item.Id == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
        if (lot is null)
        {
            return AppResult<AcquisitionLotDto>.NotFound("No matching record.");
        }

        // Creating the items and re-allocating must be atomic: if allocation fails (e.g. a manual lot no
        // longer balances) the new draft items must not be left orphaned without a lot.
        await using IDbContextTransaction transaction = await db.Database.BeginTransactionAsync(cancellationToken);

        List<(InventoryItem Item, NewLotItemDto Input)> created = [];
        foreach (NewLotItemDto input in newItems)
        {
            InventoryItem item = new()
            {
                OrganizationId = currentUser.OrganizationId,
                Title = input.Title.Trim(),
                Category = TrimToNull(input.Category),
                Brand = TrimToNull(input.Brand),
                Condition = TrimToNull(input.Condition),
                StorageLocation = TrimToNull(input.StorageLocation),
                EstimatedSalePrice = input.EstimatedSalePrice,
                Notes = TrimToNull(input.Notes),
                Status = InventoryStatus.Purchased,
                PurchasedAt = lot.PurchasedAt,
            };
            db.InventoryItems.Add(item);
            created.Add((item, input));
        }

        // Persist so the new items have identities before we re-run the shared allocation machinery.
        await db.SaveChangesAsync(cancellationToken);

        // Preserve each existing item's allocation as its manual input so a Manual-method lot keeps its
        // hand-set costs; Equal/Weighted methods ignore these and re-split across the full set.
        List<AcquisitionLotItemInputDto> mergedItems = lot.Items
            .Select(existing => new AcquisitionLotItemInputDto(
                existing.InventoryItemId,
                ManualAllocatedCost: existing.AllocatedCost,
                AllocationWeight: existing.AllocationWeight,
                Notes: existing.Notes))
            .Concat(created.Select(entry => new AcquisitionLotItemInputDto(
                entry.Item.Id,
                ManualAllocatedCost: entry.Input.ManualAllocatedCost,
                AllocationWeight: entry.Input.AllocationWeight,
                Notes: TrimToNull(entry.Input.Notes))))
            .Concat(attach
                .Distinct()
                .Where(inventoryItemId => lot.Items.All(existing => existing.InventoryItemId != inventoryItemId))
                .Select(inventoryItemId => new AcquisitionLotItemInputDto(inventoryItemId, ManualAllocatedCost: null, AllocationWeight: null, Notes: null)))
            .ToList();

        UpsertAcquisitionLotRequest mergedRequest = new(
            lot.Name,
            lot.PurchasedAt,
            lot.PurchaseSubtotal,
            lot.ShippingCost,
            lot.TaxCost,
            lot.FeeCost,
            lot.OtherCost,
            lot.AllocationMethod,
            lot.SupplierName,
            lot.SourceLocationId,
            lot.SourcingTripId,
            lot.SourcingTripStopId,
            lot.ExternalReference,
            lot.Notes,
            mergedItems,
            lot.Version);

        AppResult<AcquisitionLotDto> result = await UpsertAsync(id, mergedRequest, cancellationToken);
        if (result.Status != AppResultStatus.Ok)
        {
            // The merged lot was refused: leaving without a commit rolls back the new items.
            return result;
        }

        await transaction.CommitAsync(cancellationToken);
        return result;
    }

    private async Task<AppResult<AcquisitionLotDto>> UpsertAsync(
        Guid? existingLotId,
        UpsertAcquisitionLotRequest request,
        CancellationToken cancellationToken)
    {
        string? validation = Validate(request);
        if (validation is not null)
        {
            return AppResult<AcquisitionLotDto>.Validation(validation);
        }

        if (!await ReferencesBelongToOrganizationAsync(request, cancellationToken))
        {
            return AppResult<AcquisitionLotDto>.Validation("One or more acquisition references do not belong to this organization.");
        }

        Guid[] inventoryItemIds = request.Items.Select(item => item.InventoryItemId).Distinct().ToArray();
        List<InventoryItem> items = await db.InventoryItems
            .Where(item => inventoryItemIds.Contains(item.Id) && item.OrganizationId == currentUser.OrganizationId)
            .ToListAsync(cancellationToken);
        if (items.Count != inventoryItemIds.Length)
        {
            return AppResult<AcquisitionLotDto>.NotFound("One or more inventory items were not found.");
        }

        List<AcquisitionLotItem> existingAssignments = await db.AcquisitionLotItems
            .Where(item => inventoryItemIds.Contains(item.InventoryItemId)
                && item.OrganizationId == currentUser.OrganizationId
                && (!existingLotId.HasValue || item.AcquisitionLotId != existingLotId.Value))
            .Include(item => item.AcquisitionLot)
            .ToListAsync(cancellationToken);
        if (existingAssignments.Count > 0)
        {
            return AppResult<AcquisitionLotDto>.Conflict($"These items already belong to an acquisition lot: {string.Join(", ", existingAssignments.Select(item => item.InventoryItem?.Title ?? item.InventoryItemId.ToString()))}.");
        }

        AcquisitionLot lot;
        Guid[] oldItemIds = [];
        if (existingLotId.HasValue)
        {
            AcquisitionLot? existingLot = await db.AcquisitionLots
                .Include(item => item.Items)
                .SingleOrDefaultAsync(item => item.Id == existingLotId.Value && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
            if (existingLot is null)
            {
                return AppResult<AcquisitionLotDto>.NotFound("No matching record.");
            }

            if (request.ExpectedVersion is Guid expected && expected != existingLot.Version)
            {
                return AppResult<AcquisitionLotDto>.Conflict(LotChanged);
            }

            lot = existingLot;
            oldItemIds = lot.Items.Select(item => item.InventoryItemId).ToArray();
            db.AcquisitionLotItems.RemoveRange(lot.Items);
        }
        else
        {
            lot = new AcquisitionLot { OrganizationId = currentUser.OrganizationId, Name = request.Name.Trim() };
            db.AcquisitionLots.Add(lot);
        }

        Apply(request, lot);
        lot.MarkChanged();

        Dictionary<Guid, decimal> allocations = Allocate(request, items);
        Dictionary<Guid, AcquisitionLotItemInputDto> inputs = request.Items
            .GroupBy(item => item.InventoryItemId)
            .ToDictionary(group => group.Key, group => group.First());

        foreach (InventoryItem item in items)
        {
            decimal allocatedCost = allocations[item.Id];
            item.PurchasePrice = allocatedCost;
            item.PurchasedAt ??= lot.PurchasedAt;
            if (item.Status is InventoryStatus.Draft or InventoryStatus.Researching or InventoryStatus.Watchlist)
            {
                item.Status = InventoryStatus.Purchased;
            }

            db.AcquisitionLotItems.Add(new AcquisitionLotItem
            {
                OrganizationId = currentUser.OrganizationId,
                AcquisitionLot = lot,
                InventoryItemId = item.Id,
                AllocatedCost = allocatedCost,
                AllocationWeight = inputs[item.Id].AllocationWeight,
                Notes = TrimToNull(inputs[item.Id].Notes),
            });
        }

        Guid[] affectedItemIds = inventoryItemIds.Concat(oldItemIds).Distinct().ToArray();
        await SyncInventoryPurchaseExpenseAsync(lot, affectedItemIds, cancellationToken);
        await SyncHistoricalSaleCostBasisAsync(items, cancellationToken);

        db.AuditLogs.Add(new AuditLog
        {
            OrganizationId = currentUser.OrganizationId,
            ActorUserId = currentUser.UserId,
            EntityName = nameof(AcquisitionLot),
            EntityId = lot.Id,
            Action = existingLotId.HasValue ? "AcquisitionLotUpdated" : "AcquisitionLotCreated",
            DetailsJson = JsonSerializer.Serialize(new
            {
                lot.Name,
                lot.PurchasedAt,
                lot.PurchaseSubtotal,
                lot.ShippingCost,
                lot.TaxCost,
                lot.FeeCost,
                lot.OtherCost,
                TotalLandedCost = lot.TotalLandedCost,
                InventoryItemIds = inventoryItemIds,
            })
        });

        await db.SaveChangesAsync(cancellationToken);
        AcquisitionLot saved = await db.AcquisitionLots
            .Include(item => item.Items)
                .ThenInclude(item => item.InventoryItem)
            .SingleAsync(item => item.Id == lot.Id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
        return AppResult<AcquisitionLotDto>.Ok(saved.ToDto());
    }

    private async Task SyncInventoryPurchaseExpenseAsync(
        AcquisitionLot lot,
        IReadOnlyCollection<Guid> affectedInventoryItemIds,
        CancellationToken cancellationToken)
    {
        List<Expense> individualExpenses = await db.Expenses
            .Where(expense => expense.OrganizationId == currentUser.OrganizationId
                && expense.Category == ExpenseCategory.InventoryPurchase
                && expense.InventoryItemId.HasValue
                && affectedInventoryItemIds.Contains(expense.InventoryItemId.Value)
                && expense.AcquisitionLotId == null)
            .ToListAsync(cancellationToken);

        Expense? lotExpense = await db.Expenses.SingleOrDefaultAsync(
            expense => expense.OrganizationId == currentUser.OrganizationId
                && expense.Category == ExpenseCategory.InventoryPurchase
                && expense.AcquisitionLotId == lot.Id,
            cancellationToken);

        decimal previousTrackedAmount = individualExpenses.Sum(expense => expense.Amount) + (lotExpense?.Amount ?? 0);
        decimal nextTrackedAmount = lot.TotalLandedCost;
        db.Expenses.RemoveRange(individualExpenses);

        if (lotExpense is null)
        {
            db.Expenses.Add(new Expense
            {
                OrganizationId = currentUser.OrganizationId,
                AcquisitionLot = lot,
                SourcingTripId = lot.SourcingTripId,
                SourcingTripStopId = lot.SourcingTripStopId,
                Category = ExpenseCategory.InventoryPurchase,
                Description = $"Acquisition lot: {lot.Name}",
                Amount = nextTrackedAmount,
                OccurredAt = lot.PurchasedAt
            });
        }
        else
        {
            lotExpense.InventoryItemId = null;
            lotExpense.SourcingTripId = lot.SourcingTripId;
            lotExpense.SourcingTripStopId = lot.SourcingTripStopId;
            lotExpense.Description = $"Acquisition lot: {lot.Name}";
            lotExpense.Amount = nextTrackedAmount;
            lotExpense.OccurredAt = lot.PurchasedAt;
        }

        await ApplyBudgetDeltaAsync(nextTrackedAmount - previousTrackedAmount, cancellationToken);
    }

    private async Task SyncHistoricalSaleCostBasisAsync(IReadOnlyList<InventoryItem> items, CancellationToken cancellationToken)
    {
        Guid[] itemIds = items.Select(item => item.Id).ToArray();
        Dictionary<Guid, decimal> costs = items.ToDictionary(item => item.Id, item => item.PurchasePrice ?? 0);
        List<Sale> sales = await db.Sales
            .Include(item => item.Refunds)
            .Where(item => item.OrganizationId == currentUser.OrganizationId && itemIds.Contains(item.InventoryItemId))
            .ToListAsync(cancellationToken);

        List<Sale> changed = sales.FindAll(sale => sale.CostOfGoods != costs[sale.InventoryItemId]);
        if (changed.Count == 0)
        {
            return;
        }

        Guid[] saleIds = changed.Select(sale => sale.Id).ToArray();
        Dictionary<Guid, int> versions = await db.SaleCorrections
            .Where(item => item.OrganizationId == currentUser.OrganizationId && saleIds.Contains(item.SaleId))
            .GroupBy(item => item.SaleId)
            .Select(group => new { SaleId = group.Key, Count = group.Count() })
            .ToDictionaryAsync(row => row.SaleId, row => row.Count, cancellationToken);

        foreach (Sale sale in changed)
        {
            string before = SaleFinancialState.Snapshot(sale);
            sale.CostOfGoods = costs[sale.InventoryItemId];
            sale.RecomputeNet();
            db.SaleCorrections.Add(new SaleCorrection
            {
                OrganizationId = currentUser.OrganizationId,
                SaleId = sale.Id,
                CorrectedByUserId = currentUser.UserId,
                Reason = "Acquisition lot allocation updated cost basis.",
                BeforeJson = before,
                AfterJson = SaleFinancialState.Snapshot(sale),
                Version = versions.GetValueOrDefault(sale.Id) + 1,
            });
        }
    }

    private async Task ApplyBudgetDeltaAsync(decimal delta, CancellationToken cancellationToken)
    {
        if (delta == 0)
        {
            return;
        }

        Budget? budget = await db.Budgets
            .Where(item => item.OrganizationId == currentUser.OrganizationId && item.IsActive)
            .OrderByDescending(item => item.StartsAt)
            .FirstOrDefaultAsync(cancellationToken);

        if (budget is not null)
        {
            budget.CurrentAmount -= delta;
        }
    }

    private static bool InAnotherLot(DbUpdateException exception) =>
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_AcquisitionLotItems_OrganizationId_InventoryItemId" };

    /// <summary>
    /// Another save to the lot won — by version, by taking the item first, or by Postgres choosing this session as the
    /// victim when both rewrote the lot's item rows at once.
    /// </summary>
    private static bool LostRaceForLot(Exception exception) =>
        SaveConflicts.Unwrap(exception) is { } failure && (SaveConflicts.LostRace(failure) || InAnotherLot(failure));

    private static Dictionary<Guid, decimal> Allocate(UpsertAcquisitionLotRequest request, IReadOnlyList<InventoryItem> items)
    {
        // A costs-only lot with nothing itemized yet allocates to nothing; the full landed cost stays unallocated.
        if (items.Count == 0)
        {
            return new Dictionary<Guid, decimal>();
        }

        decimal total = RoundMoney(TotalLandedCost(request));
        Dictionary<Guid, AcquisitionLotItemInputDto> inputs = request.Items
            .GroupBy(item => item.InventoryItemId)
            .ToDictionary(group => group.Key, group => group.First());

        if (request.AllocationMethod == AcquisitionLotAllocationMethod.Manual)
        {
            Dictionary<Guid, decimal> manual = inputs.ToDictionary(
                pair => pair.Key,
                pair => RoundMoney(pair.Value.ManualAllocatedCost ?? 0));
            decimal manualTotal = manual.Sum(pair => pair.Value);
            if (Math.Abs(manualTotal - total) > 0.01m)
            {
                throw new InvalidOperationException("Manual allocations must equal the lot's landed cost.");
            }

            return manual;
        }

        decimal[] weights = items.Select(item =>
        {
            if (request.AllocationMethod == AcquisitionLotAllocationMethod.WeightedByExpectedValue)
            {
                decimal? explicitWeight = inputs[item.Id].AllocationWeight;
                if (explicitWeight is > 0) return explicitWeight.Value;
                return item.EstimatedSalePrice ?? item.SellerAskingPrice ?? item.PurchasePrice ?? 0;
            }

            return 1m;
        }).ToArray();

        if (weights.Sum() <= 0)
        {
            weights = items.Select(_ => 1m).ToArray();
        }

        decimal weightTotal = weights.Sum();
        Dictionary<Guid, decimal> result = new();
        decimal allocated = 0;
        for (int index = 0; index < items.Count; index++)
        {
            decimal amount = index == items.Count - 1
                ? total - allocated
                : RoundMoney(total * weights[index] / weightTotal);
            result[items[index].Id] = amount;
            allocated += amount;
        }

        return result;
    }

    private async Task<bool> ReferencesBelongToOrganizationAsync(UpsertAcquisitionLotRequest request, CancellationToken cancellationToken)
    {
        if (request.SourceLocationId.HasValue)
        {
            bool locationExists = await db.SourceLocations.AnyAsync(
                item => item.Id == request.SourceLocationId.Value && item.OrganizationId == currentUser.OrganizationId,
                cancellationToken);
            if (!locationExists) return false;
        }

        if (request.SourcingTripStopId.HasValue)
        {
            var stop = await db.SourcingTripStops
                .Where(item => item.Id == request.SourcingTripStopId.Value && item.OrganizationId == currentUser.OrganizationId)
                .Select(item => new { item.SourcingTripId })
                .SingleOrDefaultAsync(cancellationToken);
            if (stop is null) return false;
            if (request.SourcingTripId.HasValue && stop.SourcingTripId != request.SourcingTripId.Value) return false;
        }

        if (request.SourcingTripId.HasValue)
        {
            bool tripExists = await db.SourcingTrips.AnyAsync(
                item => item.Id == request.SourcingTripId.Value && item.OrganizationId == currentUser.OrganizationId,
                cancellationToken);
            if (!tripExists) return false;
        }

        return true;
    }

    private static void Apply(UpsertAcquisitionLotRequest request, AcquisitionLot lot)
    {
        lot.Name = request.Name.Trim();
        lot.SupplierName = TrimToNull(request.SupplierName);
        lot.SourceLocationId = request.SourceLocationId;
        lot.SourcingTripId = request.SourcingTripId;
        lot.SourcingTripStopId = request.SourcingTripStopId;
        lot.PurchasedAt = request.PurchasedAt ?? DateTimeOffset.UtcNow;
        lot.PurchaseSubtotal = RoundMoney(request.PurchaseSubtotal);
        lot.ShippingCost = RoundMoney(request.ShippingCost);
        lot.TaxCost = RoundMoney(request.TaxCost);
        lot.FeeCost = RoundMoney(request.FeeCost);
        lot.OtherCost = RoundMoney(request.OtherCost);
        lot.AllocationMethod = request.AllocationMethod;
        lot.ExternalReference = TrimToNull(request.ExternalReference);
        lot.Notes = TrimToNull(request.Notes);
    }

    private static string? Validate(UpsertAcquisitionLotRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Name))
        {
            return "Acquisition lot name is required.";
        }

        // Items may be empty: record a costs-only lot now, itemize it later via POST {id}/items.
        if (request.PurchasedAt?.UtcDateTime.Date > DateTime.UtcNow.Date)
        {
            return "Purchase date cannot be in the future.";
        }

        if (request.PurchaseSubtotal < 0 || request.ShippingCost < 0 || request.TaxCost < 0 || request.FeeCost < 0 || request.OtherCost < 0)
        {
            return "Purchase subtotal and landed costs cannot be negative.";
        }

        if (TotalLandedCost(request) <= 0)
        {
            return "Total landed cost must be greater than zero.";
        }

        IReadOnlyList<AcquisitionLotItemInputDto> items = request.Items ?? [];

        // Manual allocation only has to balance once the lot has been itemized.
        if (items.Count > 0 && request.AllocationMethod == AcquisitionLotAllocationMethod.Manual)
        {
            if (items.Any(item => item.ManualAllocatedCost is null or < 0))
            {
                return "Manual allocation requires a non-negative allocated cost for every item.";
            }

            decimal manualTotal = items.Sum(item => item.ManualAllocatedCost ?? 0);
            if (Math.Abs(RoundMoney(manualTotal) - RoundMoney(TotalLandedCost(request))) > 0.01m)
            {
                return "Manual allocations must equal the lot's landed cost.";
            }
        }

        if (items.Any(item => item.AllocationWeight is < 0))
        {
            return "Allocation weights cannot be negative.";
        }

        return null;
    }

    private static decimal TotalLandedCost(UpsertAcquisitionLotRequest request) =>
        request.PurchaseSubtotal + request.ShippingCost + request.TaxCost + request.FeeCost + request.OtherCost;

    private static decimal RoundMoney(decimal value) =>
        decimal.Round(value, 2, MidpointRounding.AwayFromZero);
}
