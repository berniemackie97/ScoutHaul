using Microsoft.EntityFrameworkCore;
using HaulScout.Application.Common;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Inventory;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

public class PhotoSyncWakeSignalTests
{
    private static HaulScoutDbContext NewContext(PhotoSyncWakeSignal signal)
    {
        DbContextOptions<HaulScoutDbContext> options = new DbContextOptionsBuilder<HaulScoutDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .AddInterceptors(new PhotoSyncWakeInterceptor(signal))
            .Options;
        return new HaulScoutDbContext(options, new TenantContext());
    }

    [Fact]
    public async Task Saving_an_organization_wakes_the_worker()
    {
        PhotoSyncWakeSignal signal = new();
        await using HaulScoutDbContext db = NewContext(signal);

        db.Organizations.Add(new Organization { Name = "Overhaul" });
        await db.SaveChangesAsync();

        Assert.True(await signal.WaitAsync(TimeSpan.Zero, CancellationToken.None));
        Assert.False(await signal.WaitAsync(TimeSpan.Zero, CancellationToken.None));
    }

    [Fact]
    public async Task Saving_something_else_does_not_wake_it()
    {
        PhotoSyncWakeSignal signal = new();
        await using HaulScoutDbContext db = NewContext(signal);

        db.Users.Add(new AppUser { Email = "op@x.com", DisplayName = "Operator" });
        await db.SaveChangesAsync();

        Assert.False(await signal.WaitAsync(TimeSpan.Zero, CancellationToken.None));
    }

    [Fact]
    public async Task The_workers_own_saves_are_muted()
    {
        PhotoSyncWakeSignal signal = new();
        await using HaulScoutDbContext db = NewContext(signal);

        using (signal.Mute())
        {
            db.Organizations.Add(new Organization { Name = "Overhaul" });
            await db.SaveChangesAsync();
        }

        Assert.False(await signal.WaitAsync(TimeSpan.Zero, CancellationToken.None));

        db.Organizations.Add(new Organization { Name = "Second" });
        await db.SaveChangesAsync();
        Assert.True(await signal.WaitAsync(TimeSpan.Zero, CancellationToken.None));
    }
}
