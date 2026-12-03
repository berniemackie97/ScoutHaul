using HaulScout.Application.Common;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Channels;

/// <summary>Records that an item is live on an account — the one way, whether the extension or a person says so.</summary>
public sealed class ListingRecorder(IChannelCoverageStore store)
{
    public async Task<AppResult> RecordLiveAsync(
        InventoryItem item, ChannelAccount account, decimal? price, string? listingUrl, DateTimeOffset now, CancellationToken cancellationToken)
    {
        string? url = Text.TrimToNull(listingUrl);
        string? externalId = null;
        if (url is not null)
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out Uri? parsed) || parsed.Scheme != Uri.UriSchemeHttps || url.Length > 1000)
            {
                return AppResult.Validation("That is not a link to a listing.");
            }

            if (ListingPlatforms.Find(account.Channel) is ListingPlatform platform)
            {
                externalId = platform.Owns(parsed) ? platform.ListingId(parsed) : null;
                if (externalId is null)
                {
                    return AppResult.Validation($"That is not a link to a {platform.Platform} listing.");
                }

                // The path is what names a listing; a query can carry tracking or session values.
                url = parsed.GetLeftPart(UriPartial.Path);
            }
        }

        if (externalId is not null && await store.IsClaimedAsync(item.OrganizationId, account.Id, externalId, item.Id, cancellationToken))
        {
            return AppResult.Conflict("That listing is already recorded for another item.");
        }

        ChannelListing? listing = item.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == account.Id);
        if (listing is null)
        {
            listing = new ChannelListing
            {
                OrganizationId = item.OrganizationId,
                InventoryItemId = item.Id,
                ChannelAccountId = account.Id,
            };
            store.Add(listing);
        }

        ChannelPresence.RecordLive(listing, item, price, externalId, url, now);

        if (externalId is not null
            && await store.FindPlatformListingAsync(item.OrganizationId, account.Channel, externalId, cancellationToken)
                is PlatformListing { ReconcileStatus: PlatformListingReconcileStatus.Pending } imported)
        {
            imported.ReconcileStatus = PlatformListingReconcileStatus.Linked;
            imported.ReconciledInventoryItemId = item.Id;
            imported.ReconciledChannelListingId = listing.Id;
            imported.ReconciledAt = now;
        }

        return AppResult.Ok();
    }
}
