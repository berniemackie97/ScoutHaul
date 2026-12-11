using HaulScout.Application.Common;
using HaulScout.Application.Inventory;
using HaulScout.Infrastructure.Inventory;

namespace HaulScout.Api.Services;

/// <summary>
/// Brings listing photos onto their inventory items, a few at a time, in the background.
///
/// It runs here rather than inside the scan that delivered the listings because photos are heavy: a first sync of a
/// whole wardrobe is hundreds of images, and a browser waiting on a batch call must not carry that. Draining it
/// steadily instead means an operator sees photos fill in over a few minutes, and a marketplace that will not
/// answer costs a scan nothing.
///
/// Each organization is served in its own scope with its own tenant, so every query and write is scoped exactly as
/// it would be inside that operator's request.
///
/// While work is owed it drains every <c>IntervalSeconds</c>. Once nothing is owed it idles until a save touches a
/// listing or organization (<see cref="PhotoSyncWakeSignal"/>) or <c>IdleIntervalSeconds</c> passes, so an idle
/// service sends no database traffic and the host may sleep it.
/// </summary>
public sealed class ListingPhotoSyncWorker(
    IServiceScopeFactory scopes,
    IConfiguration configuration,
    TimeProvider clock,
    PhotoSyncWakeSignal wake,
    ILogger<ListingPhotoSyncWorker> logger) : BackgroundService
{
    private bool Enabled => configuration.GetValue("Sync:Photos:Enabled", true);
    private TimeSpan Interval => TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Sync:Photos:IntervalSeconds", 15), 5, 600));
    private int OrganizationsPerCycle => Math.Clamp(configuration.GetValue("Sync:Photos:OrganizationsPerCycle", 3), 1, 20);
    private TimeSpan IdleInterval => TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Sync:Photos:IdleIntervalSeconds", 1800), 60, 86400));
    // A save pings before an outer transaction commits; give it a moment so the drain sees the rows.
    private static readonly TimeSpan SettleDelay = TimeSpan.FromSeconds(2);
    private int ListingsPerCycle => Math.Clamp(configuration.GetValue("Sync:Photos:ListingsPerCycle", 5), 1, 50);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            bool owed = false;
            if (Enabled)
            {
                try
                {
                    using (wake.Mute())
                    {
                        owed = await DrainAsync(stoppingToken);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    // One bad cycle must not stop the worker for the life of the service.
                    logger.LogError(exception, "Listing photo sync failed this cycle.");
                    owed = true;
                }
            }

            try
            {
                if (await wake.WaitAsync(owed ? Interval : IdleInterval, stoppingToken))
                {
                    await Task.Delay(SettleDelay, stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    /// <summary>True when some organization still owed photos this cycle.</summary>
    private async Task<bool> DrainAsync(CancellationToken cancellationToken)
    {
        DateTimeOffset retryBefore = clock.GetUtcNow().AddHours(-1);
        IReadOnlyList<Guid> organizations;
        await using (AsyncServiceScope finding = scopes.CreateAsyncScope())
        {
            IInventoryPhotoSyncStore store = finding.ServiceProvider.GetRequiredService<IInventoryPhotoSyncStore>();
            organizations = await store.ListOrganizationsWithPendingPhotosAsync(OrganizationsPerCycle, retryBefore, cancellationToken);
        }

        foreach (Guid organizationId in organizations)
        {
            await using AsyncServiceScope scope = scopes.CreateAsyncScope();
            scope.ServiceProvider.GetRequiredService<ITenantContext>().SetOrganization(organizationId);
            InventoryPhotoSyncService sync = scope.ServiceProvider.GetRequiredService<InventoryPhotoSyncService>();
            PhotoSyncOutcome outcome = await sync.SyncPendingAsync(ListingsPerCycle, cancellationToken);

            if (outcome.ItemsUpdated > 0 || outcome.PhotosAdded > 0 || outcome.PhotosRemoved > 0)
            {
                logger.LogInformation(
                    "Listing photos synced. OrganizationId={OrganizationId} Listings={Listings} Items={Items} Added={Added} Removed={Removed}",
                    organizationId, outcome.Listings, outcome.ItemsUpdated, outcome.PhotosAdded, outcome.PhotosRemoved);
            }

            foreach (string failure in outcome.Failures)
            {
                logger.LogWarning("Listing photos could not be synced. OrganizationId={OrganizationId} Reason={Reason}", organizationId, failure);
            }
        }

        return organizations.Count > 0;
    }
}
