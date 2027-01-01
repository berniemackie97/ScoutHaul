using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Application.Services;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.PlatformOrders;

/// <summary>
/// Idempotently imports normalized marketplace orders from CSV parsers or API callers.
/// The service owns validation, upsert, and source-line replacement so controllers stay HTTP-only.
/// </summary>
public sealed class PlatformOrderIngestionService(
    IPlatformOrderImportStore store,
    ICurrentUserContext currentUser,
    PlatformOrderSuggestionService suggestionService,
    PlatformOrderWorkflowService reconciliation,
    PlatformOrderAutoMatchService autoMatch)
{
    /// <param name="rejections">
    /// When given, an order that cannot be taken is set aside here with its reason and the rest are ingested, so one
    /// bad order never sinks a batch. When null, the first such order refuses the whole call, as a file import does.
    /// </param>
    public async Task<(IngestPlatformOrdersResultDto? Result, string? Error)> IngestAsync(
        string? defaultPlatform,
        IReadOnlyList<IngestPlatformOrderInput> orders,
        Guid? channelAccountId,
        CancellationToken cancellationToken,
        List<IngestRejection>? rejections = null)
    {
        List<string> existingChannels = await ExistingChannels(cancellationToken);
        string? defaultChannel = SalesChannelCatalog.CanonicalValue(defaultPlatform, existingChannels);

        List<(IngestPlatformOrderInput Input, string Channel, string ExternalOrderId)> normalized = [];
        foreach (IngestPlatformOrderInput input in orders)
        {
            string externalOrderId = (input.ExternalOrderId ?? string.Empty).Trim();
            string? channel = SalesChannelCatalog.CanonicalValue(input.Platform, existingChannels) ?? defaultChannel;
            string? problem = Problem(input, externalOrderId, channel);
            if (problem is not null)
            {
                if (rejections is null)
                {
                    return (null, problem);
                }

                rejections.Add(new IngestRejection(externalOrderId.Length == 0 ? "(no order id)" : Text.Clip(externalOrderId, 200) ?? externalOrderId, problem));
                continue;
            }

            normalized.Add((input, channel!, externalOrderId));
        }

        HashSet<string> keys = normalized.Select(entry => entry.ExternalOrderId).ToHashSet();
        List<PlatformOrder> existing = (await store.ListImportedOrdersByExternalIdsAsync(
            currentUser.OrganizationId,
            keys,
            cancellationToken)).ToList();
        List<PlatformOrder> adoptable = await AdoptionCandidatesAsync(normalized.Select(entry => entry.Input), existing, cancellationToken);
        TimeZoneInfo zone = Organization.ZoneOf(await store.FindTimeZoneIdAsync(currentUser.OrganizationId, cancellationToken));

        int created = 0, updated = 0, skipped = 0, unchanged = 0;
        List<Guid> touched = [];
        // Orders that stayed reconciled but whose imported figures may have moved; their sales are
        // re-synced after the save so corrected fees land without re-queuing them for a person.
        List<Guid> resyncOrderIds = [];

        foreach ((IngestPlatformOrderInput incoming, string channel, string externalOrderId) in normalized)
        {
            IngestPlatformOrderInput input = incoming;
            PlatformOrder? order = existing.SingleOrDefault(candidate =>
                candidate.Platform == channel && candidate.ExternalOrderId == externalOrderId);
            if (order is null && Adopt(adoptable, input, channel, zone) is PlatformOrder same)
            {
                string before = same.ExternalOrderId;
                order = same;
                input = SameSale(order, input, externalOrderId);
                if (order.ExternalOrderId != before)
                {
                    await store.RekeySalesOrderAsync(currentUser.OrganizationId, channel, before, order.ExternalOrderId, cancellationToken);
                }

                existing.Add(order);
            }

            if (order is null)
            {
                order = new PlatformOrder
                {
                    OrganizationId = currentUser.OrganizationId,
                    Platform = channel,
                    ExternalOrderId = externalOrderId,
                    ChannelAccountId = channelAccountId,
                    KeysAreDerived = input.KeysAreDerived,
                };
                store.AddPlatformOrder(order);
                existing.Add(order);
                ApplyImportedFields(order, input, channelAccountId, isNew: true, zone);
                ReplaceLines(order, MergeLines(input.Lines, []), preserveExistingMappings: false);
                created++;
            }
            else if (order.Status != PlatformOrderStatus.Ignored)
            {
                // An identical re-import changes nothing: no lines rewritten, no re-sync, and it is
                // counted as unchanged. It used to count as updated and rewrite every line, so an
                // import history could not say what an export actually changed.
                string factsBefore = OrderFingerprint(order);
                string linesBefore = LinesFingerprint(order.Lines.Select(Facts));
                List<LineFacts> merged = MergeLines(input.Lines, order.Lines);
                ApplyImportedFields(order, input, channelAccountId, isNew: false, zone);

                if (OrderFingerprint(order) == factsBefore && LinesFingerprint(merged) == linesBefore)
                {
                    unchanged++;
                    touched.Add(order.Id);
                    continue;
                }

                bool wasReconciled = order.Status == PlatformOrderStatus.Reconciled;
                ReplaceLines(order, merged, preserveExistingMappings: wasReconciled);

                // Re-importing used to demote every reconciled order back into the queue, so a weekly
                // export meant redoing matching already done. Demotion conflated two different needs:
                // "a human must map a line" and "the sale's figures are stale". Only the first is a
                // person's job. A reconciled order returns to the queue solely when the re-import
                // left a line unmapped — one the seller added or changed on the platform. When the
                // mappings all survive it stays settled and is re-synced automatically below, so
                // corrected fees still reach the sale without asking anyone.
                if (wasReconciled)
                {
                    if (order.Lines.Any(line => line.InventoryItemId is null))
                    {
                        order.Status = PlatformOrderStatus.Imported;
                    }
                    else
                    {
                        resyncOrderIds.Add(order.Id);
                    }
                }

                updated++;
            }
            else
            {
                skipped++;
                continue;
            }

            touched.Add(order.Id);
        }

        await store.SaveChangesAsync(cancellationToken);

        // Reconciling with no line maps re-applies the order's current platform figures to the sales
        // its lines already point at — the same correction the operator used to trigger by hand after
        // the import demoted the order. Doing it here keeps the money accurate without the busywork.
        foreach (Guid orderId in resyncOrderIds)
        {
            await reconciliation.ReconcileAsync(
                orderId, new ReconcilePlatformOrderRequest([]), cancellationToken);
        }

        IReadOnlyList<PlatformOrder> imported = await store.ListImportedOrdersForDisplayAsync(
            currentUser.OrganizationId,
            touched,
            cancellationToken);

        int autoReconciled = await autoMatch.PlanAndApplyAsync(imported, cancellationToken);

        // Re-read after auto-reconciling so the caller sees final states, not the pre-settle snapshot.
        IReadOnlyList<PlatformOrder> refreshed = autoReconciled == 0
            ? imported
            : await store.ListImportedOrdersForDisplayAsync(currentUser.OrganizationId, touched, cancellationToken);

        Dictionary<Guid, PlatformLineSuggestion> suggestions =
            await suggestionService.BuildSuggestionsAsync(refreshed, cancellationToken);
        List<PlatformOrderDto> dtos = refreshed.Select(order => PlatformOrderDtoFactory.ToPlatformOrderDto(order, suggestions)).ToList();
        return (new IngestPlatformOrdersResultDto(created, updated, skipped, autoReconciled, dtos, unchanged, rejections), null);
    }

    /// <summary>Why one order cannot be taken, or null when it can.</summary>
    private static string? Problem(IngestPlatformOrderInput input, string externalOrderId, string? channel)
    {
        if (externalOrderId.Length == 0)
        {
            return "Every order needs an external order id.";
        }

        if (channel is null)
        {
            return $"Order {externalOrderId} has no recognized sales channel.";
        }

        if (input.Lines is null || input.Lines.Count == 0)
        {
            return $"Order {externalOrderId} has no line items.";
        }

        if (Oversized(input) is string oversized)
        {
            return $"Order {Text.Clip(externalOrderId, 40)} has {oversized}.";
        }

        if (new[] { input.ItemsSubtotal, input.ShippingCharged, input.TaxCollected ?? 0, input.FeeTotal ?? 0 }.Any(value => value < 0)
            || (input.ShippingCost.HasValue && input.ShippingCost.Value < 0)
            || input.Lines.Any(line => line.UnitPrice < 0 || line.Quantity <= 0))
        {
            return $"Order {externalOrderId} has negative money or a non-positive quantity.";
        }

        return null;
    }

    /// <summary>A line as it will be written. <see cref="RawJson"/> is evidence, so it never counts as a change.</summary>
    private sealed record LineFacts(
        string Title,
        decimal UnitPrice,
        int Quantity,
        string? ExternalItemId,
        string? Sku,
        decimal? ShippingCharged,
        decimal? TaxCollected,
        decimal? PlatformFees,
        decimal? SellerShippingCost,
        decimal? NetSales,
        decimal? TotalSales,
        string? FeeBreakdownJson,
        string? RawJson);

    private static LineFacts Facts(PlatformOrderLine line) => new(
        line.Title, line.UnitPrice, line.Quantity, line.ExternalItemId, line.Sku, line.ShippingCharged, line.TaxCollected,
        line.PlatformFees, line.SellerShippingCost, line.NetSales, line.TotalSales, line.FeeBreakdownJson, line.RawJson);

    /// <summary>
    /// The incoming lines, with every figure the source left out taken from the line already recorded
    /// for the same listing. The All Orders export has no fees; the fee report and a scan do. Without
    /// this, re-importing the export after either wiped the fees — and re-synced the wiped figures onto
    /// the settled sales.
    /// </summary>
    private static List<LineFacts> MergeLines(IEnumerable<IngestPlatformOrderLineInput> incoming, IEnumerable<PlatformOrderLine> recorded)
    {
        Dictionary<string, PlatformOrderLine> recordedByItem = recorded
            .Where(line => !string.IsNullOrWhiteSpace(line.ExternalItemId))
            .GroupBy(line => line.ExternalItemId!, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.First(), StringComparer.OrdinalIgnoreCase);

        return incoming.Select(line =>
        {
            string? externalItemId = Text.TrimToNull(line.ExternalItemId);
            PlatformOrderLine? was = externalItemId is not null ? recordedByItem.GetValueOrDefault(externalItemId) : null;
            return new LineFacts(
                Text.Fit(line.Title, PlatformOrderLine.Limits.Title) ?? "Untitled item",
                line.UnitPrice,
                line.Quantity <= 0 ? 1 : line.Quantity,
                externalItemId,
                Text.TrimToNull(line.Sku) ?? was?.Sku,
                line.ShippingCharged ?? was?.ShippingCharged,
                line.TaxCollected ?? was?.TaxCollected,
                line.PlatformFees ?? was?.PlatformFees,
                line.SellerShippingCost ?? was?.SellerShippingCost,
                line.NetSales ?? was?.NetSales,
                line.TotalSales ?? was?.TotalSales,
                Text.TrimToNull(line.FeeBreakdownJson) ?? was?.FeeBreakdownJson,
                Text.TrimToNull(line.RawJson) ?? was?.RawJson);
        }).ToList();
    }

    /// <summary>
    /// The order-level facts an import sets: everything ApplyImportedFields writes except evidence and scrape times.
    /// Delivery belongs here: a scan whose only news is "delivered" must still reach the order.
    /// </summary>
    private static string OrderFingerprint(PlatformOrder order) => ImportFingerprint.Of(
        order.ChannelAccountId, order.BuyerName, order.BuyerReference, order.BuyerEmail, order.BuyerNote,
        order.ShipToName, order.ShipToPhone, order.ShipToLine1, order.ShipToLine2, order.ShipToCity, order.ShipToRegion,
        order.ShipToPostalCode, order.ShipToCountry, order.OrderedAt, order.PaidAt, order.ShippedAt, order.DeliveredAt,
        order.FulfillmentStage, order.ItemsSubtotal,
        order.ShippingCharged, order.TaxCollected, order.FeeTotal, order.FeesPending, order.SellerShippingCost, order.PayoutAmount,
        order.Currency, order.TaxRemittedByPlatform, ImportFingerprint.Json(order.FeeBreakdownJson), order.Carrier, order.TrackingNumber);

    /// <summary>Line facts in a stable order, so the same lines compare equal however they were listed.</summary>
    private static string LinesFingerprint(IEnumerable<LineFacts> lines) =>
        string.Join((char)0x1E, lines
            .Select(line => ImportFingerprint.Of(line.Title, line.UnitPrice, line.Quantity, line.ExternalItemId, line.Sku,
                line.ShippingCharged, line.TaxCollected, line.PlatformFees, line.SellerShippingCost, line.NetSales, line.TotalSales,
                ImportFingerprint.Json(line.FeeBreakdownJson)))
            .Order(StringComparer.Ordinal));

    /// <summary>
    /// Writes what this source says about the order. The figures every source carries — when, items,
    /// shipping, tax — are replaced; anything the source leaves out keeps what another source recorded.
    /// </summary>
    private static void ApplyImportedFields(PlatformOrder order, IngestPlatformOrderInput input, Guid? channelAccountId, bool isNew, TimeZoneInfo zone)
    {
        if (channelAccountId.HasValue)
        {
            order.ChannelAccountId = channelAccountId;
        }
        order.BuyerName = Text.Fit(input.BuyerName, PlatformOrder.Limits.BuyerName) ?? order.BuyerName;
        order.BuyerReference = Text.Fit(input.BuyerReference, PlatformOrder.Limits.BuyerReference) ?? order.BuyerReference;
        order.BuyerEmail = Text.TrimToNull(input.BuyerEmail) ?? order.BuyerEmail;
        order.BuyerNote = Text.Fit(input.BuyerNote, PlatformOrder.Limits.BuyerNote) ?? order.BuyerNote;
        order.ShipToName = Text.Fit(input.ShipToName, PlatformOrder.Limits.ShipToName) ?? order.ShipToName;
        order.ShipToPhone = Text.Fit(input.ShipToPhone, PlatformOrder.Limits.ShipToPhone) ?? order.ShipToPhone;
        order.ShipToLine1 = Text.Fit(input.ShipToLine1, PlatformOrder.Limits.ShipToLine) ?? order.ShipToLine1;
        order.ShipToLine2 = Text.Fit(input.ShipToLine2, PlatformOrder.Limits.ShipToLine) ?? order.ShipToLine2;
        order.ShipToCity = Text.Fit(input.ShipToCity, PlatformOrder.Limits.ShipToCity) ?? order.ShipToCity;
        order.ShipToRegion = Text.Fit(input.ShipToRegion, PlatformOrder.Limits.ShipToRegion) ?? order.ShipToRegion;
        order.ShipToPostalCode = Text.Fit(input.ShipToPostalCode, PlatformOrder.Limits.ShipToPostalCode) ?? order.ShipToPostalCode;
        order.ShipToCountry = Text.Fit(input.ShipToCountry, PlatformOrder.Limits.ShipToCountry) ?? order.ShipToCountry;

        // A source that knows only the day never moves an order another source placed within that day.
        if (isNew || !input.OrderedOnDayOnly || DayOf(order.OrderedAt, zone) != DayOf(input.OrderedAt, zone))
        {
            order.OrderedAt = input.OrderedAt;
        }

        order.PaidAt = input.PaidAt ?? order.PaidAt;
        order.ShippedAt = input.ShippedAt ?? order.ShippedAt;
        order.DeliveredAt = input.DeliveredAt ?? order.DeliveredAt;

        // A marketplace only moves an order forward. A scan that read an older page must not walk it back.
        if (input.FulfillmentStage > order.FulfillmentStage)
        {
            order.FulfillmentStage = input.FulfillmentStage;
        }

        order.FulfillmentDetail = Text.Fit(input.FulfillmentDetail, PlatformOrder.Limits.FulfillmentDetail) ?? order.FulfillmentDetail;
        order.ItemsSubtotal = input.ItemsSubtotal;
        order.ShippingCharged = input.ShippingCharged;
        order.TaxCollected = input.TaxCollected ?? (isNew ? 0 : order.TaxCollected);

        if (input.FeeTotal is decimal fees)
        {
            order.FeeTotal = fees;
            order.FeesPending = false;
        }
        else if (isNew)
        {
            order.FeeTotal = 0;
            order.FeesPending = input.FeesPending;
        }

        order.SellerShippingCost = input.ShippingCost ?? order.SellerShippingCost;
        order.PayoutAmount = input.PayoutAmount ?? order.PayoutAmount;
        order.Currency = string.IsNullOrWhiteSpace(input.Currency) ? "USD" : input.Currency.Trim().ToUpperInvariant();
        order.TaxRemittedByPlatform = input.TaxRemittedByPlatform;
        order.FeeBreakdownJson = Text.TrimToNull(input.FeeBreakdownJson) ?? order.FeeBreakdownJson;
        order.Carrier = Text.Fit(input.Carrier, PlatformOrder.Limits.Carrier) ?? order.Carrier;
        string? cleanedIncomingTracking = CleanTracking(input.TrackingNumber);
        string? existingTracking = CleanTracking(order.TrackingNumber);
        order.TrackingNumber = cleanedIncomingTracking ?? existingTracking;
        order.RawJson = Text.TrimToNull(input.RawJson) ?? order.RawJson;
        order.ScrapedAt = DateTimeOffset.UtcNow;
    }

    private static string? CleanTracking(string? raw)
    {
        string? trimmed = Text.TrimToNull(raw);
        if (trimmed is null)
        {
            return null;
        }

        // Guard against UI button labels (e.g. eBay Seller Hub's "+ Add tracking") ever landing as tracking numbers.
        if (trimmed.StartsWith('+')
            || trimmed.Contains("add tracking", StringComparison.OrdinalIgnoreCase)
            || (trimmed.Contains(' ') && !trimmed.Any(char.IsDigit)))
        {
            return null;
        }

        return trimmed;
    }

    private void ReplaceLines(PlatformOrder order, IReadOnlyList<LineFacts> lines, bool preserveExistingMappings)
    {
        Dictionary<string, Guid?> mappingsByExternalId = preserveExistingMappings
            ? order.Lines
                .Where(line => !string.IsNullOrWhiteSpace(line.ExternalItemId) && line.InventoryItemId.HasValue)
                .GroupBy(line => line.ExternalItemId!, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.First().InventoryItemId, StringComparer.OrdinalIgnoreCase)
            : [];
        List<PlatformOrderLine> replacementLines = [];

        foreach (LineFacts line in lines)
        {
            replacementLines.Add(new PlatformOrderLine
            {
                OrganizationId = currentUser.OrganizationId,
                PlatformOrderId = order.Id,
                Title = line.Title,
                UnitPrice = line.UnitPrice,
                Quantity = line.Quantity,
                ExternalItemId = line.ExternalItemId,
                Sku = line.Sku,
                ShippingCharged = line.ShippingCharged,
                TaxCollected = line.TaxCollected,
                PlatformFees = line.PlatformFees,
                SellerShippingCost = line.SellerShippingCost,
                NetSales = line.NetSales,
                TotalSales = line.TotalSales,
                FeeBreakdownJson = line.FeeBreakdownJson,
                RawJson = line.RawJson,
                InventoryItemId = line.ExternalItemId is not null && mappingsByExternalId.TryGetValue(line.ExternalItemId, out Guid? mapped) ? mapped : null,
            });
        }

        store.ReplacePlatformOrderLines(order, replacementLines);
    }

    /// <summary>
    /// Orders a marketplace shows as cancelled. One not yet turned into sales is set aside, as a
    /// person pressing Ignore would, with a cancellation recorded for the portal. One already posted
    /// to sales comes back for a person to review. An id never imported requires no ledger entry.
    /// </summary>
    public async Task<PlatformOrderCancellations> ApplyCancellationsAsync(
        string platform,
        IReadOnlyCollection<string> externalOrderIds,
        CancellationToken cancellationToken)
    {
        string? channel = SalesChannelCatalog.CanonicalValue(platform, await ExistingChannels(cancellationToken));
        HashSet<string> keys = externalOrderIds.Select(id => id.Trim()).Where(id => id.Length > 0).ToHashSet(StringComparer.Ordinal);
        if (channel is null || keys.Count == 0)
        {
            return new PlatformOrderCancellations(0, []);
        }

        int setAside = 0;
        bool trackingCleaned = false;
        List<string> stillRecorded = [];
        foreach (PlatformOrder order in await store.ListImportedOrdersByExternalIdsAsync(currentUser.OrganizationId, keys, cancellationToken))
        {
            if (order.Platform != channel)
            {
                continue;
            }

            string? cleanedTracking = CleanTracking(order.TrackingNumber);
            if (order.TrackingNumber != cleanedTracking)
            {
                order.TrackingNumber = cleanedTracking;
                trackingCleaned = true;
            }

            if (order.Status == PlatformOrderStatus.Imported
                || (order.Status == PlatformOrderStatus.Ignored && order.CancelledOnPlatformAt is null))
            {
                order.Status = PlatformOrderStatus.Ignored;
                order.CancelledOnPlatformAt ??= DateTimeOffset.UtcNow;
                setAside++;
            }
            else if (order.Status == PlatformOrderStatus.Reconciled && order.CancelledOnPlatformAt is null)
            {
                // Recorded as a sale already. Undoing one moves stock and money, so it is written down and put in
                // front of a person instead of being reversed behind their back.
                order.CancelledOnPlatformAt = DateTimeOffset.UtcNow;
                stillRecorded.Add(order.ExternalOrderId);
            }
        }

        if (setAside > 0 || stillRecorded.Count > 0 || trackingCleaned)
        {
            await store.SaveChangesAsync(cancellationToken);
        }

        return new PlatformOrderCancellations(setAside, stillRecorded);
    }

    /// <summary>
    /// An identifier too long for its column, named — or null. Identifiers are matched on, so one is never cut to fit;
    /// free text is, where it is written.
    /// </summary>
    private static string? Oversized(IngestPlatformOrderInput input)
    {
        (string? Value, int Limit, string Name)[] identifiers =
        [
            (input.ExternalOrderId?.Trim(), PlatformOrder.Limits.ExternalOrderId, "an order id"),
            (Text.TrimToNull(input.TrackingNumber), PlatformOrder.Limits.TrackingNumber, "a tracking number"),
            (Text.TrimToNull(input.BuyerEmail), PlatformOrder.Limits.BuyerEmail, "a buyer email"),
            (Text.TrimToNull(input.Currency), 3, "a currency code"),
            .. input.Lines.SelectMany(line => new[]
            {
                (Text.TrimToNull(line.ExternalItemId), PlatformOrderLine.Limits.ExternalItemId, "an item id"),
                (Text.TrimToNull(line.Sku), PlatformOrderLine.Limits.Sku, "a SKU"),
            }),
        ];
        return identifiers.FirstOrDefault(entry => entry.Value is not null && entry.Value.Length > entry.Limit) is { Name: not null } found
            ? $"{found.Name} longer than {found.Limit} characters"
            : null;
    }

    /// <summary>The calendar day an instant falls on where the business keeps its days: what "the same day" means for a sale.</summary>
    private static DateOnly DayOf(DateTimeOffset instant, TimeZoneInfo zone) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(instant, zone).DateTime);

    /// <summary>
    /// Orders that may be an incoming sale under the other kind of key: one source made its keys up from the sale's
    /// details, the other carries the marketplace's own.
    /// </summary>
    private async Task<List<PlatformOrder>> AdoptionCandidatesAsync(
        IEnumerable<IngestPlatformOrderInput> inputs,
        IReadOnlyCollection<PlatformOrder> alreadyFound,
        CancellationToken cancellationToken)
    {
        string[] buyers = inputs
            .Select(input => Text.TrimToNull(input.BuyerReference))
            .OfType<string>()
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (buyers.Length == 0)
        {
            return [];
        }

        HashSet<Guid> found = alreadyFound.Select(order => order.Id).ToHashSet();
        return (await store.ListOrdersByBuyersAsync(currentUser.OrganizationId, buyers, cancellationToken))
            .Where(order => !found.Contains(order.Id))
            .ToList();
    }

    /// <summary>The one order that is this sale under the other kind of key: same channel and buyer, same day, same items price.</summary>
    private static PlatformOrder? Adopt(List<PlatformOrder> adoptable, IngestPlatformOrderInput input, string channel, TimeZoneInfo zone)
    {
        string? buyer = Text.TrimToNull(input.BuyerReference);
        List<PlatformOrder> matches = adoptable
            .Where(order => order.Platform == channel
                && order.KeysAreDerived != input.KeysAreDerived
                && order.ItemsSubtotal == input.ItemsSubtotal
                && string.Equals(order.BuyerReference, buyer, StringComparison.OrdinalIgnoreCase)
                && DayOf(order.OrderedAt, zone) == DayOf(input.OrderedAt, zone))
            .ToList();

        // Two candidates is ambiguity, and guessing between them could merge two real sales into one.
        if (matches.Count != 1)
        {
            return null;
        }

        adoptable.Remove(matches[0]);
        return matches[0];
    }

    /// <summary>
    /// Makes an adopted order and the incoming sale agree on keys, the real ones winning. A one-line order keeps its
    /// line under one key, so the inventory match filed under it survives.
    /// </summary>
    private static IngestPlatformOrderInput SameSale(PlatformOrder order, IngestPlatformOrderInput input, string externalOrderId)
    {
        PlatformOrderLine? onlyLine = order.Lines.Count == 1 ? order.Lines.First() : null;
        bool oneLineEach = onlyLine is not null && input.Lines.Count == 1;
        if (!input.KeysAreDerived)
        {
            order.ExternalOrderId = externalOrderId;
            order.KeysAreDerived = false;
            if (oneLineEach)
            {
                onlyLine!.ExternalItemId = Text.TrimToNull(input.Lines[0].ExternalItemId);
            }

            return input;
        }

        return oneLineEach
            ? input with { KeysAreDerived = false, Lines = [input.Lines[0] with { ExternalItemId = onlyLine!.ExternalItemId }] }
            : input with { KeysAreDerived = false };
    }

    private async Task<List<string>> ExistingChannels(CancellationToken cancellationToken)
    {
        IReadOnlyList<string> saleChannels = await store.ListKnownSalesChannelsAsync(currentUser.OrganizationId, cancellationToken);
        IReadOnlyList<string> listingChannels = await store.ListKnownListingChannelsAsync(currentUser.OrganizationId, cancellationToken);
        return saleChannels.Concat(listingChannels).Distinct(StringComparer.OrdinalIgnoreCase).Order().ToList();
    }
}

/// <param name="SetAside">Orders not yet turned into sales, now ignored.</param>
/// <param name="StillRecorded">External ids of orders already turned into sales, for a person to correct.</param>
public sealed record PlatformOrderCancellations(int SetAside, IReadOnlyList<string> StillRecorded);
