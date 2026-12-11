using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using HaulScout.Domain.Entities;

namespace HaulScout.Infrastructure.Inventory;

/// <summary>Wakes the listing photo worker when a save may have made photos owed, so it can idle instead of polling.</summary>
public sealed class PhotoSyncWakeSignal
{
    private readonly SemaphoreSlim gate = new(0, 1);
    private readonly AsyncLocal<bool> muted = new();

    public void Ping()
    {
        if (muted.Value)
        {
            return;
        }

        try
        {
            gate.Release();
        }
        catch (SemaphoreFullException)
        {
            // Already pending.
        }
    }

    /// <summary>Ignores pings from this async flow, so the worker's own saves do not wake it.</summary>
    public IDisposable Mute()
    {
        muted.Value = true;
        return new Unmute(this);
    }

    /// <summary>True when pinged before the timeout.</summary>
    public Task<bool> WaitAsync(TimeSpan timeout, CancellationToken cancellationToken) => gate.WaitAsync(timeout, cancellationToken);

    private sealed class Unmute(PhotoSyncWakeSignal signal) : IDisposable
    {
        public void Dispose() => signal.muted.Value = false;
    }
}

/// <summary>Pings <see cref="PhotoSyncWakeSignal"/> after any save that touched a listing or an organization.</summary>
public sealed class PhotoSyncWakeInterceptor(PhotoSyncWakeSignal signal) : SaveChangesInterceptor
{
    private readonly ConditionalWeakTable<DbContext, object> touched = [];

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        Note(eventData.Context);
        return result;
    }

    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        Note(eventData.Context);
        return ValueTask.FromResult(result);
    }

    public override int SavedChanges(SaveChangesCompletedEventData eventData, int result)
    {
        Fire(eventData.Context);
        return result;
    }

    public override ValueTask<int> SavedChangesAsync(
        SaveChangesCompletedEventData eventData, int result, CancellationToken cancellationToken = default)
    {
        Fire(eventData.Context);
        return ValueTask.FromResult(result);
    }

    private void Note(DbContext? context)
    {
        if (context is null)
        {
            return;
        }

        bool relevant = context.ChangeTracker.Entries()
            .Any(entry => entry.State is EntityState.Added or EntityState.Modified
                && entry.Entity is PlatformListing or Organization);
        if (relevant)
        {
            touched.AddOrUpdate(context, true);
        }
    }

    private void Fire(DbContext? context)
    {
        if (context is not null && touched.Remove(context))
        {
            signal.Ping();
        }
    }
}
