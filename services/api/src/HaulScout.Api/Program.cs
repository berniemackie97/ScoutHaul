using HaulScout.Infrastructure.Orders;
using HaulScout.Infrastructure.Storefront;
using System.IO.Compression;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using HaulScout.Api;
using HaulScout.Api.Authentication;
using HaulScout.Api.Configuration;
using HaulScout.Api.Middleware;
using HaulScout.Api.Services;
using HaulScout.Application;
using HaulScout.Infrastructure;
using HaulScout.Infrastructure.Persistence;

// Load .env into environment variables before the config builder reads them.
// Production cloud hosts inject real variables and ship no .env files, so this is a no-op there.
// Local profile overrides are still allowed explicitly through HAULSCOUT_ENV/HAULSCOUT_ENV_FILE.
bool hasExplicitLocalProfile =
    !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("HAULSCOUT_ENV")) ||
    !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("HAULSCOUT_ENV_FILE"));

if (hasExplicitLocalProfile ||
    !string.Equals(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT"), "Production", StringComparison.OrdinalIgnoreCase))
{
    DotEnv.LoadForDevelopment(Directory.GetCurrentDirectory());
}

bool photoRepairCommand = args.Length > 0 && args[0] == "repair-photo-metadata";
WebApplicationBuilder builder = WebApplication.CreateBuilder(photoRepairCommand ? [] : args);

// ── Serialization ────────────────────────────────────────────────
builder.Services
    .AddControllers()
    .AddJsonOptions(options => options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));

// ── Swagger / Health / Problem Details ───────────────────────────
if (builder.Environment.IsDevelopment())
{
    builder.Services.AddEndpointsApiExplorer();
    builder.Services.AddSwaggerGen();
}

builder.Services.AddHealthChecks();
builder.Services.AddProblemDetails();
builder.Services.AddHttpContextAccessor();

// ── Authentication ───────────────────────────────────────────────
SupabaseAuthOptions supabaseAuth = SupabaseAuthOptions.FromConfiguration(builder.Configuration)
    ?? throw new InvalidOperationException("Authentication:Supabase:Url is required.");
SupabaseAuthOptions storefrontSupabaseAuth =
    SupabaseAuthOptions.FromConfiguration(builder.Configuration, "Authentication:StorefrontSupabase")
    ?? supabaseAuth;

SupabaseSigningKeyResolver signingKeyResolver = new(supabaseAuth);
SupabaseSigningKeyResolver storefrontSigningKeyResolver = new(storefrontSupabaseAuth);
builder.Services.AddSingleton(supabaseAuth);
builder.Services.AddSingleton(signingKeyResolver);
builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options => SupabaseBearerConfiguration.Configure(options, supabaseAuth, signingKeyResolver))
    .AddJwtBearer(
        StorefrontAuthDefaults.Scheme,
        options => SupabaseBearerConfiguration.Configure(
            options, storefrontSupabaseAuth, storefrontSigningKeyResolver))
    // Paired browsers (the sync extension) authenticate with a device token, never a person's session.
    .AddScheme<AuthenticationSchemeOptions, SyncAgentAuthenticationHandler>(SyncAgentAuthDefaults.Scheme, configureOptions: null);

builder.Services.AddApiAdapters(builder.Configuration);
builder.Services.AddAuthorization(options =>
{
    options.FallbackPolicy = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build();
});

// ── Response Compression ─────────────────────────────────────────
// JSON compresses ~6x; images are already compressed and keep their default exclusion.
builder.Services.AddResponseCompression(options =>
{
    options.EnableForHttps = true;
    options.Providers.Add<BrotliCompressionProvider>();
    options.Providers.Add<GzipCompressionProvider>();
});
builder.Services.Configure<BrotliCompressionProviderOptions>(options => options.Level = CompressionLevel.Fastest);
builder.Services.Configure<GzipCompressionProviderOptions>(options => options.Level = CompressionLevel.Fastest);

// ── Client address ───────────────────────────────────────────────
// The host's edge proxy is the only hop trusted. Its address is not fixed, so the limit is on hops, not networks:
// anything a caller puts in X-Forwarded-For itself sits further left and is ignored.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.ForwardLimit = 1;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

// ── Rate Limiting ────────────────────────────────────────────────
builder.Services.AddApiRateLimiting();

// ── CORS ─────────────────────────────────────────────────────────
builder.Services.AddCors(options =>
{
    options.AddPolicy("Default", policy =>
    {
        policy.AllowAnyHeader().AllowAnyMethod().WithExposedHeaders("Retry-After");

        if (builder.Environment.IsDevelopment())
        {
            policy.SetIsOriginAllowed(origin =>
                origin.StartsWith("http://localhost", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("http://127.0.0.1", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("http://192.168.", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("http://10.", StringComparison.OrdinalIgnoreCase)
                || origin.StartsWith("exp://", StringComparison.OrdinalIgnoreCase));
            return;
        }

        string[] allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
        policy.WithOrigins(allowedOrigins);
    });
});

// ── Application / Infrastructure ─────────────────────────────────
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);

// Listing photos reach their inventory items in the background: a first sync is hundreds of images, which no
// browser's scan should wait on. Tests run without it (`Sync:Photos:Enabled`).
builder.Services.AddHostedService<ListingPhotoSyncWorker>();
builder.Services.AddHostedService<PhotoObjectStorageBackfillWorker>();

// ═════════════════════════════════════════════════════════════════
WebApplication app = builder.Build();
if (photoRepairCommand)
{
    await PhotoMetadataRepairCommand.RunAsync(app.Services, app.Logger, args[1..], CancellationToken.None);
    return;
}

// First, so HTTPS handling and rate limits see the caller rather than the proxy.
app.UseForwardedHeaders();

// ── Exception Handling ───────────────────────────────────────────
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler();
    app.UseHsts();
    app.UseHttpsRedirection();
}

// ── Security Headers ─────────────────────────────────────────────
app.UseSecurityHeaders();
// ── Database Migration ───────────────────────────────────────────
if (app.Configuration.GetValue("Database:ApplyMigrationsOnStartup", false))
{
    using IServiceScope scope = app.Services.CreateScope();
    HaulScoutDbContext db = scope.ServiceProvider.GetRequiredService<HaulScoutDbContext>();
    db.Database.Migrate();

    // The storefront shelf self-heals on every boot: rows that predate the save-time synchronizer (or were
    // written around EF) get their listings built here, so a deploy never depends on someone remembering a
    // manual reconcile call.
    await StoreShelfBootstrap.ReconcileAllAsync(
        db,
        scope.ServiceProvider.GetRequiredService<TimeProvider>(),
        app.Logger);

    // Buyers recorded twice before imports learned to recognise an existing customer are folded back
    // together here, for the same reason: the data should be right without anyone remembering to fix it.
    await CustomerConvergenceBootstrap.ConvergeDuplicatesAsync(db, app.Logger);
}

// ── Swagger (dev only) ───────────────────────────────────────────
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
    app.MapGet("/", () => Results.Redirect("/swagger"));
}
else
{
    app.MapGet("/", () => Results.Ok(new { service = "HaulScout API", status = "ok" })).AllowAnonymous();
}

// ── Middleware Pipeline ──────────────────────────────────────────
// CORS precedes the rate limiter so a browser can read a 429; authentication does too, so people are limited by who
// they are rather than by a shared address.
app.UseResponseCompression();
app.UseCors("Default");
app.Use(async (context, next) =>
{
    try
    {
        await next();
    }
    catch (UnauthorizedAccessException exception) when (!context.Response.HasStarted)
    {
        bool isAuthenticated = context.User.Identity?.IsAuthenticated == true;
        int statusCode = isAuthenticated
            ? StatusCodes.Status403Forbidden
            : StatusCodes.Status401Unauthorized;
        context.Response.StatusCode = statusCode;
        await context.Response.WriteAsJsonAsync(new Microsoft.AspNetCore.Mvc.ProblemDetails
        {
            Status = statusCode,
            Title = isAuthenticated ? "Forbidden" : "Unauthorized",
            Detail = exception.Message,
            Type = isAuthenticated
                ? "https://tools.ietf.org/html/rfc9110#section-15.5.4"
                : "https://tools.ietf.org/html/rfc9110#section-15.5.2"
        });
    }
});
app.UseAuthentication();
app.UseRateLimiter();
app.UseAuthorization();
app.UseMiddleware<IdempotencyMiddleware>();

app.MapHealthChecks("/health").AllowAnonymous();
app.MapControllers();
app.Run();

/// <summary>Visible to the HTTP tests, which host the real pipeline in memory.</summary>
public partial class Program;
