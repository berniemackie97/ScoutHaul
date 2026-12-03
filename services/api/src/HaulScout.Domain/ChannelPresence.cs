using HaulScout.Domain.Entities;

namespace HaulScout.Domain;

public enum ChannelCoverageState
{
    Missing,

    /// <summary>It was listed here and is not any more.</summary>
    Ended,

    Live,

    /// <summary>Live on this marketplace under another of the business's accounts.</summary>
    LiveOnSibling,

    PendingDelist,
    Excluded,
    Sold,
}

/// <summary>How an item stands on a channel, and what a person saying so does to the record.</summary>
public static class ChannelPresence
{
    public static bool IsLive(ChannelListingStatus status) =>
        status is ChannelListingStatus.Active or ChannelListingStatus.PendingDelist;

    public static bool IsGap(ChannelCoverageState state) => state is ChannelCoverageState.Missing or ChannelCoverageState.Ended;

    public static ChannelCoverageState StateOn(ChannelAccount account, IReadOnlyCollection<ChannelListing> itemListings)
    {
        ChannelListing? own = itemListings.FirstOrDefault(listing => listing.ChannelAccountId == account.Id);
        switch (own?.Status)
        {
            case ChannelListingStatus.Active:
                return ChannelCoverageState.Live;
            case ChannelListingStatus.PendingDelist:
                return ChannelCoverageState.PendingDelist;
            case ChannelListingStatus.Excluded:
                return ChannelCoverageState.Excluded;
            case ChannelListingStatus.Sold:
                return ChannelCoverageState.Sold;
        }

        bool sibling = itemListings.Any(listing => IsLive(listing.Status)
            && string.Equals(listing.ChannelAccount?.Channel, account.Channel, StringComparison.Ordinal));
        if (sibling)
        {
            return ChannelCoverageState.LiveOnSibling;
        }

        return own?.Status == ChannelListingStatus.Delisted ? ChannelCoverageState.Ended : ChannelCoverageState.Missing;
    }

    /// <summary>A person says the item is live here. An item that sold meanwhile must come straight back down.</summary>
    public static void RecordLive(ChannelListing listing, InventoryItem item, decimal? price, string? externalId, string? url, DateTimeOffset now)
    {
        listing.Status = InventoryLifecycle.IsSold(item.Status) ? ChannelListingStatus.PendingDelist : ChannelListingStatus.Active;
        listing.ListedPrice = price ?? listing.ListedPrice;
        // A relist has a new number; keeping the old one would tie this presence to a listing that ended.
        listing.ExternalListingId = externalId;
        listing.ExternalUrl = url;
        listing.ListedAt = now;
        listing.LastSyncedAt = now;
        listing.LastError = null;
        item.MarkListed(now);
    }
}
