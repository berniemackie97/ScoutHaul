using HaulScout.Application.Inventory;
using HaulScout.Domain;

namespace HaulScout.Application.Contracts;

// Inventory items, product identities, reference menus, acquisition lots, bundles, photos, issues.

public sealed record UpsertProductIdentityRequest(
    string Title,
    string? Brand,
    string? Model,
    string? Category,
    string? Upc,
    string? Ean,
    string? Isbn,
    string? Sku,
    string? SearchQuery,
    string? Notes);

public sealed record ProductIdentityDto(
    Guid Id,
    string Title,
    string? Brand,
    string? Model,
    string? Category,
    string? Upc,
    string? Ean,
    string? Isbn,
    string? Sku,
    string? SearchQuery,
    string? Notes,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

/// <param name="Colors">The item's colors, main one first. Null leaves them as they are, for clients that do not edit them.</param>
public sealed record UpsertInventoryItemRequest(
    Guid? ProductIdentityId,
    Guid? SourcingTripId,
    Guid? SourcingTripStopId,
    Guid? SourceLocationId,
    string Title,
    string? Description,
    string? Category,
    string? Brand,
    string? Model,
    IReadOnlyList<string>? Colors,
    string? Condition,
    string? SizeSystem,
    string? SizeValue,
    string? AttributesJson,
    string? MeasurementsJson,
    string? StorageLocation,
    string? Accessories,
    string? MissingParts,
    string? TestingNotes,
    string? CleaningNotes,
    string? ListingNotes,
    decimal? SellerAskingPrice,
    decimal? PurchasePrice,
    decimal? EstimatedSalePrice,
    string? Barcode,
    string? Notes,
    InventoryOwnershipType? OwnershipType = null,
    InventoryFunctionalStatus? FunctionalStatus = null,
    InventoryCompletenessStatus? CompletenessStatus = null,
    InventoryAuthenticityStatus? AuthenticityStatus = null,
    InventoryPackagingStatus? PackagingStatus = null,
    string? ManufacturerPartNumber = null,
    string? SerialNumber = null,
    string? CountryOfOrigin = null,
    int? ManufactureYear = null,
    decimal? Length = null,
    decimal? Width = null,
    decimal? Height = null,
    DimensionUnit? DimensionUnit = null,
    decimal? Weight = null,
    WeightUnit? WeightUnit = null,
    InventoryStatus? Status = null);

public sealed record ChangeInventoryStatusRequest(InventoryStatus Status);

public sealed record InventoryReferenceOptionDto(
    string Value,
    string Label,
    string? Group = null,
    string? ParentValue = null,
    bool IsLegacy = false,
    // What a standard value means, such as "Unworn, tags attached"; values an organization added have none.
    string? Hint = null);

public sealed record InventoryReferenceDataDto(
    IReadOnlyList<InventoryReferenceOptionDto> Categories,
    IReadOnlyList<InventoryReferenceOptionDto> Brands,
    IReadOnlyList<InventoryReferenceOptionDto> Models,
    IReadOnlyList<InventoryReferenceOptionDto> Conditions,
    IReadOnlyList<InventoryReferenceOptionDto> Colors,
    IReadOnlyList<InventoryReferenceOptionDto> SizeSystems,
    IReadOnlyList<InventoryReferenceOptionDto> Sizes,
    IReadOnlyList<InventoryReferenceOptionDto> StorageLocations,
    IReadOnlyList<InventoryReferenceOptionDto> Countries,
    // Which fields each kind of item has; editors render from this rather than from their own lists.
    IReadOnlyList<ItemProfileDto> Profiles);

public sealed record ItemFieldDto(ItemField Field, string Label, ListingReadiness Readiness);

public sealed record ItemAttributeDto(string Key, string Label, IReadOnlyList<string>? Options, int MaxValues);

public sealed record ItemProfileDto(
    string Key,
    string Label,
    IReadOnlyList<string> Categories,
    IReadOnlyList<ItemFieldDto> Fields,
    IReadOnlyList<ItemAttributeDto> Attributes,
    IReadOnlyList<string> SizeSystems,
    string BrandLabel,
    // The standard conditions this kind of item is described in, best first; empty means all of them.
    IReadOnlyList<string> Conditions,
    IReadOnlyList<ItemMeasurementDto> Measurements);

public sealed record ItemMeasurementDto(string Key, string Label);

public sealed record InventoryItemDto(
    Guid Id,
    Guid? ProductIdentityId,
    Guid? SourcingTripId,
    Guid? SourcingTripStopId,
    Guid? SourceLocationId,
    string Title,
    string? Description,
    string? Category,
    string? Brand,
    string? Model,
    IReadOnlyList<string> Colors,
    string? Condition,
    string? SizeSystem,
    string? SizeValue,
    string? AttributesJson,
    string? MeasurementsJson,
    string? StorageLocation,
    string? Accessories,
    string? MissingParts,
    string? TestingNotes,
    string? CleaningNotes,
    string? ListingNotes,
    InventoryStatus Status,
    decimal? SellerAskingPrice,
    decimal? PurchasePrice,
    decimal? EstimatedSalePrice,
    string? Barcode,
    string? Notes,
    IReadOnlyList<string> PhotoUrls,
    IReadOnlyList<InventoryPhotoDto> Photos,
    string? HeroPhotoThumbnailUrl,
    bool IsArchived,
    bool IsBundle,
    int BundleComponentCount,
    IReadOnlyList<InventoryBundleComponentDto> BundleComponents,
    Guid? AcquisitionLotId,
    string? AcquisitionLotName,
    decimal? AcquisitionAllocatedCost,
    InventoryLifecycleGroup LifecycleGroup,
    bool IsSold,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    InventoryOwnershipType OwnershipType,
    InventoryFunctionalStatus FunctionalStatus,
    InventoryCompletenessStatus CompletenessStatus,
    InventoryAuthenticityStatus AuthenticityStatus,
    InventoryPackagingStatus PackagingStatus,
    string? ManufacturerPartNumber,
    string? SerialNumber,
    string? CountryOfOrigin,
    int? ManufactureYear,
    decimal? Length,
    decimal? Width,
    decimal? Height,
    DimensionUnit DimensionUnit,
    decimal? Weight,
    WeightUnit WeightUnit,
    DateTimeOffset? PurchasedAt = null);

/// <summary>Aggregate over a filtered inventory set (whole result, not just the page) for the inventory KPIs.</summary>
/// <param name="EstimatedResaleValue">What the set is expected to sell for, falling back to the seller's ask.</param>
/// <param name="AskingValue">
/// The asks alone, with no fallback. Consigned stock is reported both ways — what the consignor wants
/// for it and what we expect to get — and one number cannot stand in for the other.
/// </param>
/// <param name="NeedsBenchWork">How many of the set are waiting on repair, per <see cref="InventoryBenchWork"/>.</param>
public sealed record InventorySummaryDto(
    int Total,
    int ActiveItems,
    int ReadyOrListed,
    int Sold,
    decimal CapitalDeployed,
    decimal EstimatedResaleValue,
    decimal AskingValue,
    int NeedsBenchWork,
    int CustomerOwned,
    int NonFunctional);

/// <summary>A searchable, sortable, paged page of inventory plus the summary over the whole filtered set.</summary>
public sealed record InventoryListDto(
    IReadOnlyList<InventoryItemDto> Items,
    int Total,
    int Page,
    int PageSize,
    int PageCount,
    InventorySummaryDto Summary,
    // Per row: where it is listed, what it sold for, how long it has been held.
    IReadOnlyList<InventoryRowFactsDto>? Facts = null,
    // How many match the search in each lifecycle group, whichever group is being shown.
    IReadOnlyList<InventoryLifecycleCountDto>? LifecycleCounts = null);

public sealed record InventoryChannelPresenceDto(string Platform, ChannelListingStatus Status, decimal? Price, string? Url);

public sealed record InventoryRowFactsDto(
    Guid InventoryItemId,
    DateTimeOffset AcquiredAt,
    IReadOnlyList<InventoryChannelPresenceDto> Channels,
    string? SoldOn = null,
    decimal? SoldPrice = null,
    decimal? NetProfit = null,
    DateTimeOffset? SoldAt = null,
    Guid? OrderId = null);

public sealed record InventoryLifecycleCountDto(InventoryLifecycleGroup Group, int Count);

/// <summary>Read several known items at once. Repeated ids count once; at most 100 different ones.</summary>
public sealed record BatchInventoryRequest(IReadOnlyList<Guid> Ids);

/// <summary>Put many items in one place at once — a bin, a shelf, a tote. Null or blank clears it.</summary>
public sealed record SetInventoryLocationRequest(IReadOnlyList<Guid> InventoryItemIds, string? StorageLocation);

public sealed record BulkInventoryUpdateResultDto(int Updated, int NotFound);

/// <summary>Folds duplicate records of one physical item into the record to keep.</summary>
public sealed record MergeInventoryItemsRequest(Guid KeepId, IReadOnlyList<Guid> DuplicateIds);

public sealed record MergeInventoryItemsResultDto(Guid KeptId, int Merged);

public sealed record AcquisitionLotItemInputDto(
    Guid InventoryItemId,
    decimal? ManualAllocatedCost = null,
    decimal? AllocationWeight = null,
    string? Notes = null);

/// <summary>The money position across every acquisition lot, whatever page of them is on screen.</summary>
/// <param name="Unallocated">Landed cost not yet carried by an item — the work still to do, in money.</param>
public sealed record AcquisitionLotSummaryDto(
    int TotalLots,
    decimal TotalSpend,
    decimal TotalAllocated,
    decimal Unallocated);

/// <summary>A searchable, paged page of acquisition lots plus the summary over every lot.</summary>
public sealed record AcquisitionLotListDto(
    IReadOnlyList<AcquisitionLotDto> Items,
    int Total,
    int Page,
    int PageSize,
    int PageCount,
    AcquisitionLotSummaryDto Summary);

/// <summary>
/// Everything bought from one source, rolled up.
///
/// Suppliers are not a first-class entity yet — they are the name attributed on each acquisition lot
/// — so this is the rollup, computed over every lot rather than over whichever page of lots a caller
/// happened to fetch. The admin portal used to do this in the browser across the newest 200 lots and
/// present the result as total spend.
/// </summary>
/// <param name="Attributed">False for the single bucket holding lots with no supplier named.</param>
public sealed record SupplierRollupDto(
    string Supplier,
    bool Attributed,
    int Lots,
    int Items,
    decimal Spend,
    DateTimeOffset? LastPurchase);

/// <param name="TotalSpend">Landed cost across every lot, attributed or not.</param>
/// <param name="AttributedSuppliers">How many distinct named sources there are — the unattributed bucket is not one.</param>
public sealed record SupplierRollupListDto(
    IReadOnlyList<SupplierRollupDto> Suppliers,
    int TotalLots,
    decimal TotalSpend,
    int AttributedSuppliers);

public sealed record UpsertAcquisitionLotRequest(
    string Name,
    DateTimeOffset? PurchasedAt,
    decimal PurchaseSubtotal,
    decimal ShippingCost,
    decimal TaxCost,
    decimal FeeCost,
    decimal OtherCost,
    AcquisitionLotAllocationMethod AllocationMethod,
    string? SupplierName,
    Guid? SourceLocationId,
    Guid? SourcingTripId,
    Guid? SourcingTripStopId,
    string? ExternalReference,
    string? Notes,
    IReadOnlyList<AcquisitionLotItemInputDto> Items,
    Guid? ExpectedVersion = null);

public sealed record AcquisitionLotItemDto(
    Guid Id,
    Guid InventoryItemId,
    string InventoryItemTitle,
    InventoryStatus InventoryItemStatus,
    decimal AllocatedCost,
    decimal? AllocationWeight,
    string? Notes);

/// <summary>A new inventory item to create directly inside an acquisition lot ("itemize the lot").</summary>
public sealed record NewLotItemDto(
    string Title,
    string? Category = null,
    string? Brand = null,
    string? Condition = null,
    decimal? EstimatedSalePrice = null,
    decimal? ManualAllocatedCost = null,
    decimal? AllocationWeight = null,
    string? StorageLocation = null,
    string? Notes = null);

/// <summary>Creates draft inventory items inside an existing lot, then re-allocates landed cost across all items.</summary>
/// <summary>New items to create inside a lot, existing ones to attach to it, or both — added to whatever the lot holds when the request lands.</summary>
public sealed record AddLotItemsRequest(IReadOnlyList<NewLotItemDto>? Items, IReadOnlyList<Guid>? AttachInventoryItemIds = null);

public sealed record AcquisitionLotDto(
    Guid Id,
    string Name,
    string? SupplierName,
    Guid? SourceLocationId,
    Guid? SourcingTripId,
    Guid? SourcingTripStopId,
    DateTimeOffset PurchasedAt,
    decimal PurchaseSubtotal,
    decimal ShippingCost,
    decimal TaxCost,
    decimal FeeCost,
    decimal OtherCost,
    decimal TotalLandedCost,
    decimal TotalAllocatedCost,
    AcquisitionLotAllocationMethod AllocationMethod,
    string? ExternalReference,
    string? Notes,
    IReadOnlyList<AcquisitionLotItemDto> Items,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    Guid Version);

public sealed record CreateInventoryBundleRequest(
    string Title,
    string? Description,
    string? Category,
    decimal? EstimatedSalePrice,
    InventoryStatus? Status,
    IReadOnlyList<Guid> ComponentInventoryItemIds,
    string? Notes);

public sealed record InventoryBundleComponentDto(
    Guid Id,
    Guid BundleInventoryItemId,
    Guid ComponentInventoryItemId,
    string ComponentTitle,
    InventoryStatus ComponentStatus,
    int Quantity,
    decimal CostSnapshot,
    string? Notes);

public sealed record InventoryPhotoDto(
    Guid Id,
    Guid InventoryItemId,
    bool IsHero,
    int SortOrder,
    string OriginalUrl,
    string ThumbnailUrl,
    string ContentType,
    long OriginalByteSize,
    long ThumbnailByteSize,
    int? Width,
    int? Height,
    DateTimeOffset CreatedAt);

public sealed record InventoryPhotoUploadResultDto(
    Guid InventoryItemId,
    IReadOnlyList<string> PhotoUrls,
    string? UploadedUrl,
    IReadOnlyList<InventoryPhotoDto> Photos);

/// <summary>Attach a photo by pasting the address of an image hosted elsewhere (a live listing, a supplier page).</summary>
public sealed record ImportInventoryPhotoRequest(string Url, bool IsHero = false);

public sealed record UpsertInventoryIssueRequest(
    string IssueType,
    string Severity,
    string? Note,
    Guid? InventoryPhotoId,
    int? SortOrder,
    bool? IsResolved);

public sealed record InventoryIssueDto(
    Guid Id,
    Guid InventoryItemId,
    Guid? InventoryPhotoId,
    string IssueType,
    string Severity,
    string? Note,
    int SortOrder,
    bool IsResolved,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record SetExpectedPriceRequest(decimal EstimatedSalePrice);

/// <summary>One detail where a linked marketplace listing disagrees with the item.</summary>
public sealed record ListingDifferenceDto(
    Guid ListingId,
    string Platform,
    string? ListingUrl,
    ListingDetailField Field,
    string Current,
    string Incoming,
    string? Raw);

public sealed record ApplyListingDifferenceRequest(Guid ListingId, ListingDetailField Field);
