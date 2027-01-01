using HaulScout.Domain.Entities;

namespace HaulScout.Application.Sync.Agents;

/// <summary>
/// A marketplace the sync agent has an adapter for: which loops it can run, how far back its history
/// reaches, the cadences the hub suggests and the least it allows, and how gently the agent must
/// treat the site.
/// </summary>
/// <param name="OlderSalesHint">Where sales older than <paramref name="HistoryDays"/> can come from instead, when anywhere.</param>
public sealed record SyncPlatform(
    string Platform,
    IReadOnlyList<SyncLoopKind> Loops,
    int HistoryDays,
    int SuggestedSalesMinutes,
    int MinSalesMinutes,
    int SuggestedListingsMinutes,
    int MinListingsMinutes,
    int MinSecondsBetweenRequests,
    int MaxRequestsPerMinute,
    int MaxRequestsPerDay,
    string? OlderSalesHint = null)
{
    public bool Supports(SyncLoopKind loop) => Loops.Contains(loop);

    public int MinMinutes(SyncLoopKind loop) => loop == SyncLoopKind.Sales ? MinSalesMinutes : MinListingsMinutes;
}

/// <summary>
/// The marketplaces with adapters. A platform joins this list in the same change that ships its
/// adapter in the extension; until then its accounts show as not yet supported, rather than as
/// something that silently never syncs.
/// </summary>
public static class SyncPlatforms
{
    /// <summary>
    /// eBay. Sales come from Seller Hub's order list with fees from the seller's own transaction
    /// ledger, which reaches back 90 days; listings from Manage active listings.
    /// </summary>
    public static readonly SyncPlatform Ebay = new(
        "eBay",
        [SyncLoopKind.Sales, SyncLoopKind.Listings],
        HistoryDays: 90,
        SuggestedSalesMinutes: 10,
        MinSalesMinutes: 5,
        SuggestedListingsMinutes: 240,
        MinListingsMinutes: 60,
        MinSecondsBetweenRequests: 3,
        MaxRequestsPerMinute: 12,
        MaxRequestsPerDay: 1500,
        OlderSalesHint: "For older sales, import the order report.");

    /// <summary>
    /// Vinted (vinted.com, USD). It has no seller report, so a sales scan carries each sale's money in
    /// full and reaches back through the seller's whole order history — the first scan reads all of
    /// it. The site guards itself against automation closely, so it is read more gently than eBay.
    /// </summary>
    public static readonly SyncPlatform Vinted = new(
        "Vinted",
        [SyncLoopKind.Sales, SyncLoopKind.Listings],
        HistoryDays: 3650,
        SuggestedSalesMinutes: 30,
        MinSalesMinutes: 15,
        SuggestedListingsMinutes: 240,
        MinListingsMinutes: 120,
        MinSecondsBetweenRequests: 4,
        MaxRequestsPerMinute: 10,
        MaxRequestsPerDay: 800);

    /// <summary>
    /// Poshmark. A closet page is served with its listings already in it, and Seller Hub's sales page with every sale's
    /// total, Poshmark's cut, buyer and ship-to — so both loops are page reads and no API call. The sales list reaches
    /// back through the whole history.
    /// </summary>
    public static readonly SyncPlatform Poshmark = new(
        "Poshmark",
        [SyncLoopKind.Sales, SyncLoopKind.Listings],
        HistoryDays: 3650,
        SuggestedSalesMinutes: 30,
        MinSalesMinutes: 15,
        SuggestedListingsMinutes: 240,
        MinListingsMinutes: 120,
        MinSecondsBetweenRequests: 4,
        MaxRequestsPerMinute: 10,
        MaxRequestsPerDay: 600);

    /// <summary>
    /// Depop. A shop page names its listings, and each listing's own page describes it whole. Sales come from Seller
    /// Hub's sold list, with each new or changed sale's receipt read for its money, parcel and tracking. Both lists are
    /// drawn in after the page loads.
    /// </summary>
    public static readonly SyncPlatform Depop = new(
        "Depop",
        [SyncLoopKind.Sales, SyncLoopKind.Listings],
        HistoryDays: 3650,
        SuggestedSalesMinutes: 30,
        MinSalesMinutes: 15,
        SuggestedListingsMinutes: 360,
        MinListingsMinutes: 120,
        MinSecondsBetweenRequests: 5,
        MaxRequestsPerMinute: 8,
        MaxRequestsPerDay: 400);

    /// <summary>
    /// Facebook Marketplace. Your listings page embeds Relay JSON with every active and sold listing,
    /// so a listings snapshot is a single page read with zero GraphQL scraping. Conservative limits keep
    /// Meta's anti-automation checks quiet.
    /// </summary>
    public static readonly SyncPlatform FacebookMarketplace = new(
        "Facebook Marketplace",
        [SyncLoopKind.Listings],
        HistoryDays: 3650,
        SuggestedSalesMinutes: 60,
        MinSalesMinutes: 30,
        SuggestedListingsMinutes: 240,
        MinListingsMinutes: 120,
        MinSecondsBetweenRequests: 6,
        MaxRequestsPerMinute: 6,
        MaxRequestsPerDay: 250);

    public static readonly IReadOnlyList<SyncPlatform> All = [Ebay, Vinted, Poshmark, Depop, FacebookMarketplace];

    public static SyncPlatform? Find(string? platform) =>
        All.FirstOrDefault(candidate => string.Equals(candidate.Platform, platform?.Trim(), StringComparison.OrdinalIgnoreCase));
}

/// <summary>
/// Operator-level switches for the sync agent, from configuration (<c>Sync:Agent</c>). The per-platform
/// <see cref="SyncPlatformSwitch.Enabled"/> is the remote kill switch: when a marketplace changes its
/// site and an adapter starts misreading it, turning it off stops every browser on the next heartbeat,
/// without anyone reinstalling anything.
/// </summary>
public sealed class SyncAgentOptions
{
    public const string SectionName = "Sync:Agent";

    public int HeartbeatSeconds { get; set; } = 60;

    /// <summary>How long a lease lasts without being renewed. Each batch renews it.</summary>
    public int LeaseMinutes { get; set; } = 5;

    public int PairingCodeMinutes { get; set; } = 10;

    public int TokenRotationDays { get; set; } = 7;

    /// <summary>A browser unseen for this long must be paired again; its token no longer works.</summary>
    public int InactiveAgentDays { get; set; } = 30;

    /// <summary>A browser seen within this long counts as online.</summary>
    public int OnlineWithinSeconds { get; set; } = 180;

    /// <summary>A scan request nobody picks up in this long expires, and says so.</summary>
    public int ScanRequestExpiryHours { get; set; } = 24;

    public Dictionary<string, SyncPlatformSwitch> Platforms { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public SyncPlatformSwitch For(string platform) =>
        Platforms.TryGetValue(platform, out SyncPlatformSwitch? configured) ? configured : SyncPlatformSwitch.On;
}

public sealed class SyncPlatformSwitch
{
    public static readonly SyncPlatformSwitch On = new();

    public bool Enabled { get; set; } = true;

    /// <summary>Shown to the operator when <see cref="Enabled"/> is false — "eBay changed its orders page; a fix is on the way."</summary>
    public string? DisabledReason { get; set; }

    /// <summary>Extension versions whose adapter for this platform must not run — switched off without switching off newer ones.</summary>
    public List<string> DisabledAdapterVersions { get; set; } = [];

    public bool AllowsVersion(string? extensionVersion) =>
        Enabled && (extensionVersion is null || !DisabledAdapterVersions.Contains(extensionVersion, StringComparer.OrdinalIgnoreCase));
}
