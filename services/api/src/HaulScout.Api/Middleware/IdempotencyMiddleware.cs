using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Authorization;
using HaulScout.Application.Common;
using HaulScout.Application.Organizations;
using HaulScout.Application.Security;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Middleware;

/// <summary>
/// Makes a retried write happen once.
///
/// The key is claimed before the work starts. The unique index on (organization, key) decides which request
/// proceeds; the other is told the work is already running. A claim is released if the work fails, so a genuine
/// retry is never locked out by an attempt that went nowhere.
///
/// Only endpoints behind an organization gate take part. The caller and the gate's permission are checked here, ahead
/// of the MVC filters, because a replay never reaches those filters.
/// </summary>
public sealed class IdempotencyMiddleware(RequestDelegate next, ILogger<IdempotencyMiddleware> logger)
{
    public const string KeyHeader = "X-Idempotency-Key";
    public const string ReplayedHeader = "X-Idempotency-Replayed";

    /// <summary>A claim older than this belongs to a request that died without releasing it.</summary>
    public static readonly TimeSpan ClaimTimeout = TimeSpan.FromMinutes(2);

    private static readonly TimeSpan KeepFor = TimeSpan.FromDays(14);
    private const int MaxKeyLength = 120;
    private const int MaxPathLength = 1500;

    public async Task InvokeAsync(
        HttpContext context,
        HaulScoutDbContext db,
        ICurrentUserContext currentUser,
        IOrganizationAuthorizer access,
        TimeProvider clock)
    {
        string? key = ReadKey(context.Request);
        if (key is null || !await PassesGateAsync(context, currentUser, access))
        {
            await next(context);
            return;
        }

        if (key.Length > MaxKeyLength)
        {
            await RefuseAsync(context, StatusCodes.Status400BadRequest, "Invalid request",
                $"{KeyHeader} cannot be longer than {MaxKeyLength} characters.", AppErrorCode.ValidationFailed);
            return;
        }

        DateTimeOffset now = clock.GetUtcNow();
        IdempotencyRecord claim = new()
        {
            OrganizationId = currentUser.OrganizationId,
            UserId = currentUser.UserId,
            Key = key,
            Method = context.Request.Method.ToUpperInvariant(),
            Path = Fingerprint(context.Request),
            ExpiresAt = now + KeepFor,
        };

        IdempotencyRecord? existing = await db.IdempotencyRecords
            .AsNoTracking()
            .SingleOrDefaultAsync(item => item.OrganizationId == claim.OrganizationId && item.Key == key, context.RequestAborted);

        if (existing is not null && !IsSpent(existing, now))
        {
            await AnswerFromAsync(existing, claim, context);
            return;
        }

        if (!await TryClaimAsync(db, claim, existing, context.RequestAborted))
        {
            await RefuseInProgressAsync(context);
            return;
        }

        await RunAsync(context, db, claim, clock);
    }

    private static string? ReadKey(HttpRequest request)
    {
        bool writes = HttpMethods.IsPost(request.Method) || HttpMethods.IsPut(request.Method)
            || HttpMethods.IsPatch(request.Method) || HttpMethods.IsDelete(request.Method);
        string? key = writes && request.Path.StartsWithSegments("/api") ? request.Headers[KeyHeader].FirstOrDefault()?.Trim() : null;
        return string.IsNullOrEmpty(key) ? null : key;
    }

    /// <summary>
    /// Whether the endpoint is gated and this caller would pass. When not, the request carries on and the gate gives
    /// its own refusal, so there is one wording for it.
    /// </summary>
    private static async Task<bool> PassesGateAsync(HttpContext context, ICurrentUserContext currentUser, IOrganizationAuthorizer access)
    {
        EndpointMetadataCollection? metadata = context.GetEndpoint()?.Metadata;
        IReadOnlyList<IOrganizationGate> gates = metadata?.GetOrderedMetadata<IOrganizationGate>() ?? [];
        if (gates.Count == 0 || metadata!.GetMetadata<IAllowAnonymous>() is not null)
        {
            return false;
        }

        await currentUser.ResolveAsync();
        if (currentUser.ActiveOrganizationId is not Guid organizationId)
        {
            return false;
        }

        foreach (string permission in gates.Select(gate => gate.RequiredPermission).OfType<string>())
        {
            if (!await access.HasPermission(organizationId, permission, context.RequestAborted))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>Past its keep date, or abandoned mid-flight: the key is free again.</summary>
    private static bool IsSpent(IdempotencyRecord record, DateTimeOffset now) =>
        record.ExpiresAt <= now || (record.CompletedAt is null && now - record.CreatedAt >= ClaimTimeout);

    private static async Task AnswerFromAsync(IdempotencyRecord existing, IdempotencyRecord request, HttpContext context)
    {
        if (existing.UserId != request.UserId || existing.Method != request.Method || existing.Path != request.Path)
        {
            await RefuseAsync(context, StatusCodes.Status422UnprocessableEntity, "Idempotency key already used",
                "This idempotency key was used for a different request. Send a new key.", AppErrorCode.IdempotencyKeyReused);
            return;
        }

        if (existing.CompletedAt is null)
        {
            await RefuseInProgressAsync(context);
            return;
        }

        context.Response.StatusCode = existing.StatusCode;
        context.Response.Headers[ReplayedHeader] = "true";
        if (!string.IsNullOrWhiteSpace(existing.ResponseJson))
        {
            context.Response.ContentType = "application/json; charset=utf-8";
            await context.Response.WriteAsync(existing.ResponseJson, context.RequestAborted);
        }
    }

    /// <summary>
    /// Takes the key, replacing a spent record in the same save. If another request got there first, the unique index
    /// or the missing old row fails the save, so only one of them ever does the work.
    /// </summary>
    private static async Task<bool> TryClaimAsync(
        HaulScoutDbContext db, IdempotencyRecord claim, IdempotencyRecord? spent, CancellationToken cancellationToken)
    {
        if (spent is not null)
        {
            db.IdempotencyRecords.Remove(spent);
        }

        db.IdempotencyRecords.Add(claim);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (Exception exception) when (SaveConflicts.Unwrap(exception) is { } failure
            && (SaveConflicts.LostRace(failure) || SaveConflicts.IsUniqueViolation(failure)))
        {
            return false;
        }
        finally
        {
            // Neither row may be saved again as a side effect of the handler's own work.
            db.Entry(claim).State = EntityState.Detached;
            if (spent is not null)
            {
                db.Entry(spent).State = EntityState.Detached;
            }
        }
    }

    private async Task RunAsync(HttpContext context, HaulScoutDbContext db, IdempotencyRecord claim, TimeProvider clock)
    {
        Stream originalBody = context.Response.Body;
        await using MemoryStream buffer = new();
        context.Response.Body = buffer;
        try
        {
            await next(context);
        }
        catch
        {
            await ReleaseAsync(db, claim);
            throw;
        }
        finally
        {
            context.Response.Body = originalBody;
        }

        if (context.Response.StatusCode is >= 200 and < 300)
        {
            claim.StatusCode = context.Response.StatusCode;
            claim.ResponseJson = ReadJson(context.Response, buffer);
            claim.CompletedAt = clock.GetUtcNow();
            await SettleAsync(db, claim, EntityState.Modified);
        }
        else
        {
            // The work was refused. Holding the key would answer a corrected retry with the old rejection.
            await ReleaseAsync(db, claim);
        }

        buffer.Position = 0;
        await buffer.CopyToAsync(originalBody, CancellationToken.None);
    }

    private Task ReleaseAsync(HaulScoutDbContext db, IdempotencyRecord claim) => SettleAsync(db, claim, EntityState.Deleted);

    /// <summary>
    /// Writes the claim's outcome. The work is already done or refused, so a failure here is logged rather than
    /// replacing the caller's answer; an unsettled claim times out on its own.
    /// </summary>
    private async Task SettleAsync(HaulScoutDbContext db, IdempotencyRecord claim, EntityState outcome)
    {
        // Whatever a failed handler left unsaved must not be written along with the claim.
        db.ChangeTracker.Clear();
        db.Entry(claim).State = outcome;
        try
        {
            await db.SaveChangesAsync(CancellationToken.None);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Idempotency claim {ClaimId} could not be settled as {Outcome}.", claim.Id, outcome);
        }
        finally
        {
            db.ChangeTracker.Clear();
        }
    }

    private static string? ReadJson(HttpResponse response, MemoryStream body) =>
        body.Length > 0 && response.ContentType?.Contains("json", StringComparison.OrdinalIgnoreCase) == true
            ? Encoding.UTF8.GetString(body.GetBuffer(), 0, (int)body.Length)
            : null;

    /// <summary>The path and query, or a hash of them when they would not fit the column.</summary>
    private static string Fingerprint(HttpRequest request)
    {
        string path = request.Path + request.QueryString.ToString();
        return path.Length <= MaxPathLength ? path : $"sha256:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path)))}";
    }

    private static Task RefuseInProgressAsync(HttpContext context) => RefuseAsync(
        context,
        StatusCodes.Status409Conflict,
        "Already in progress",
        "This request is already being processed. Try again in a moment.",
        AppErrorCode.RequestInFlight);

    private static async Task RefuseAsync(HttpContext context, int status, string title, string detail, string code)
    {
        ProblemDetails problem = new() { Status = status, Title = title, Detail = detail, Instance = context.Request.Path.Value };
        problem.Extensions["code"] = code;
        context.Response.StatusCode = status;
        await context.Response.WriteAsJsonAsync(problem, options: null, contentType: "application/problem+json", context.RequestAborted);
    }
}
