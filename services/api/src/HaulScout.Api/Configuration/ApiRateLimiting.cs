using System.Globalization;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using HaulScout.Api.Authentication;
using HaulScout.Api.Controllers;
using HaulScout.Application.Common;
using HaulScout.Application.Sync.Agents;

namespace HaulScout.Api.Configuration;

/// <summary>Who shares an allowance, how large it is, and what a refused caller is told.</summary>
public static class ApiRateLimiting
{
    private const string AgentPrefix = "agent:";
    private static readonly TimeSpan OneMinute = TimeSpan.FromMinutes(1);

    public static IServiceCollection AddApiRateLimiting(this IServiceCollection services) =>
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = RefuseAsync;

            // Pairing is the one anonymous sync endpoint, and a pairing code is short enough to type, so
            // guesses are held to a handful a minute per address.
            options.AddPolicy(SyncAgentAuthDefaults.PairingRateLimitPolicy, context => Window(Address(context), 10, OneMinute));

            options.AddPolicy(AppraisalsController.RateLimitPolicy, context =>
                Window(Caller(context), Setting(context, "AppraisalPermitLimit", 20), OneMinute));

            options.GlobalLimiter = PartitionedRateLimiter.CreateChained(
                PartitionedRateLimiter.Create<HttpContext, string>(AgentAddressAllowance),
                PartitionedRateLimiter.Create<HttpContext, string>(CallerAllowance));
        });

    private static RateLimitPartition<string> CallerAllowance(HttpContext context) =>
        // The storefront renders on the server, so many shoppers arrive from a few egress addresses.
        IsStorefront(context)
            ? Window($"storefront:{Address(context)}", Setting(context, "StorefrontPermitLimit", 1000), GlobalWindow(context))
            : Window(Caller(context), Setting(context, "PermitLimit", 100), GlobalWindow(context));

    /// <summary>
    /// Device tokens are limited before they are checked, so a caller could invent one per request and never run out.
    /// This holds all of an address's tokens to one larger allowance.
    /// </summary>
    private static RateLimitPartition<string> AgentAddressAllowance(HttpContext context) =>
        !IsStorefront(context) && Caller(context).StartsWith(AgentPrefix, StringComparison.Ordinal)
            ? Window($"agents:{Address(context)}", Setting(context, "AgentAddressPermitLimit", 1000), GlobalWindow(context))
            : RateLimitPartition.GetNoLimiter("not-an-agent");

    private static bool IsStorefront(HttpContext context) => context.Request.Path.StartsWithSegments("/api/storefront");

    private static TimeSpan GlobalWindow(HttpContext context) => TimeSpan.FromSeconds(Setting(context, "WindowSeconds", 60));

    private static RateLimitPartition<string> Window(string partition, int permits, TimeSpan window) =>
        RateLimitPartition.GetFixedWindowLimiter(partition, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = permits,
            Window = window,
            QueueLimit = 0,
        });

    /// <summary>The signed-in person, the paired browser, or the address when it is neither.</summary>
    private static string Caller(HttpContext context) =>
        (context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? context.User.FindFirstValue("sub")) is string user
            ? $"user:{user}"
            : SyncAgentAuthDefaults.ReadToken(context.Request) is string token
                ? $"{AgentPrefix}{SyncSecrets.HashToken(token)[..16]}"
                : Address(context);

    private static string Address(HttpContext context) => $"ip:{context.Connection.RemoteIpAddress?.ToString() ?? "unknown"}";

    private static int Setting(HttpContext context, string name, int fallback) =>
        context.RequestServices.GetRequiredService<IConfiguration>().GetValue($"RateLimiting:{name}", fallback);

    private static async ValueTask RefuseAsync(OnRejectedContext rejected, CancellationToken cancellationToken)
    {
        HttpContext context = rejected.HttpContext;
        TimeSpan wait = rejected.Lease.TryGetMetadata(MetadataName.RetryAfter, out TimeSpan retryAfter) ? retryAfter : OneMinute;
        int seconds = Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));

        ProblemDetails problem = new()
        {
            Status = StatusCodes.Status429TooManyRequests,
            Title = "Too many requests",
            Detail = $"Too many requests. Try again in {seconds} {(seconds == 1 ? "second" : "seconds")}.",
            Instance = context.Request.Path.Value,
        };
        problem.Extensions["code"] = AppErrorCode.RateLimited;

        context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        context.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
        await context.Response.WriteAsJsonAsync(problem, options: null, contentType: "application/problem+json", cancellationToken);
    }
}
