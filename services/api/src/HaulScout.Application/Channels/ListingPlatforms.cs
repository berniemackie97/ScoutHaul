using System.Text.RegularExpressions;

namespace HaulScout.Application.Channels;

/// <summary>A marketplace whose listing forms the extension can open for a person to submit.</summary>
public sealed record ListingPlatform(string Platform, string Domain, int MaxPhotos, Regex ListingPath)
{
    /// <summary>Whether the address is on this marketplace, over https, with no credentials in it.</summary>
    public bool Owns(Uri url) =>
        url.Scheme == Uri.UriSchemeHttps
        && url.UserInfo.Length == 0
        && (url.Host.Equals(Domain, StringComparison.OrdinalIgnoreCase)
            || url.Host.EndsWith($".{Domain}", StringComparison.OrdinalIgnoreCase));

    /// <summary>The listing an address names, or null when it is not one of the marketplace's listing pages.</summary>
    public string? ListingId(Uri url)
    {
        Match match = ListingPath.Match(url.AbsolutePath);
        return match.Success ? match.Groups[1].Value : null;
    }
}

public static partial class ListingPlatforms
{
    public static readonly IReadOnlyList<ListingPlatform> All =
    [
        new("eBay", "ebay.com", 24, EbayListing()),
        new("Vinted", "vinted.com", 20, VintedListing()),
        new("Poshmark", "poshmark.com", 16, PoshmarkListing()),
        new("Depop", "depop.com", 8, DepopListing()),
        new("Mercari", "mercari.com", 12, MercariListing()),
        new("Facebook Marketplace", "facebook.com", 10, FacebookMarketplaceListing()),
    ];

    public static ListingPlatform? Find(string? platform) =>
        All.FirstOrDefault(candidate => string.Equals(candidate.Platform, platform?.Trim(), StringComparison.OrdinalIgnoreCase));

    [GeneratedRegex(@"^/itm/(?:[^/]+/)?(\d{9,15})/?$")]
    private static partial Regex EbayListing();

    [GeneratedRegex(@"^/items/(\d+)(?:-[^/]*)?/?$")]
    private static partial Regex VintedListing();

    [GeneratedRegex(@"^/listing/(?:.*-)?([0-9a-f]{24})/?$")]
    private static partial Regex PoshmarkListing();

    [GeneratedRegex(@"^/products/(?!create/?$|edit/?$)([^/]+)/?$")]
    private static partial Regex DepopListing();

    [GeneratedRegex(@"^/(?:us/)?item/(m\d+)/?$")]
    private static partial Regex MercariListing();

    [GeneratedRegex(@"^/marketplace/item/(\d+)/?$")]
    private static partial Regex FacebookMarketplaceListing();
}
