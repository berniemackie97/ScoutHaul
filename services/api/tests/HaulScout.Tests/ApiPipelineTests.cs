using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using HaulScout.Api.Middleware;
using HaulScout.Application.Sync.Agents;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

/// <summary>
/// The middleware in the order Program.cs puts it, over real HTTP and without a database server.
///
/// A middleware tested on its own is handed a caller who is already resolved. That is how idempotency shipped
/// switched off: in the pipeline nothing had resolved the caller yet, and a catch hid it.
/// </summary>
public sealed class ApiPipelineTests
{
    private const string Origin = "https://admin.example.com";

    /// <summary>A developer's .env names real services; no test may load it, whichever starts the API first.</summary>
    [ModuleInitializer]
    internal static void IgnoreLocalEnvironmentFile() =>
        Environment.SetEnvironmentVariable("HAULSCOUT_ENV_FILE", Path.Combine(Path.GetTempPath(), $"no-env-{Guid.NewGuid():N}"));

    private sealed class Api(params (string Key, string Value)[] settings) : WebApplicationFactory<Program>
    {
        private readonly string database = Guid.NewGuid().ToString();

        public Guid Organization { get; } = Guid.NewGuid();

        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            foreach ((string key, string value) in settings.Concat(
            [
                ("ConnectionStrings:Postgres", "Host=unused"),
                ("Authentication:Supabase:Url", "https://tests.supabase.co"),
                ("Database:ApplyMigrationsOnStartup", "false"),
                ("Sync:Photos:Enabled", "false"),
                ("Storage:Photos:Backfill:Enabled", "false"),
                ("Cors:AllowedOrigins:0", Origin),
            ]))
            {
                builder.UseSetting(key, value);
            }

            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<DbContextOptions<HaulScoutDbContext>>();
                services.RemoveAll<IDbContextOptionsConfiguration<HaulScoutDbContext>>();
                services.AddDbContext<HaulScoutDbContext>(options => options.UseInMemoryDatabase(database));

                // Tokens are read but not verified: who signs them is SupabaseAuthConfigurationTests' subject.
                services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
                    options.TokenValidationParameters = new TokenValidationParameters
                    {
                        ValidateIssuer = false,
                        ValidateAudience = false,
                        ValidateLifetime = false,
                        RequireSignedTokens = false,
                        SignatureValidator = (token, _) => new JsonWebToken(token),
                    });
            });
        }

        /// <summary>A signed-in member of the organization.</summary>
        public async Task<HttpClient> SignInAsync(string subject, OrganizationRole role = OrganizationRole.Owner)
        {
            await WithDbAsync(async db =>
            {
                if (!await db.Organizations.AnyAsync())
                {
                    db.Organizations.Add(new Organization { Id = Organization, Name = "Overhaul Trading" });
                }

                AppUser user = new() { ExternalSubject = $"supabase:{subject}", Email = $"{subject}@x.com", DisplayName = subject };
                db.Users.Add(user);
                db.OrganizationMembers.Add(new OrganizationMember { OrganizationId = Organization, UserId = user.Id, Role = role });
                await db.SaveChangesAsync();
            });

            HttpClient client = CreateClient();
            string token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Subject = new ClaimsIdentity([new Claim("sub", subject), new Claim("email", $"{subject}@x.com")]),
            });
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            return client;
        }

        public async Task WithDbAsync(Func<HaulScoutDbContext, Task> work)
        {
            using IServiceScope scope = Services.CreateScope();
            scope.ServiceProvider.GetRequiredService<HaulScout.Application.Common.ITenantContext>().SetOrganization(Organization);
            await work(scope.ServiceProvider.GetRequiredService<HaulScoutDbContext>());
        }
    }

    private static HttpRequestMessage Expense(string key, string path = "/api/budgets/expenses") => new(HttpMethod.Post, path)
    {
        Headers = { { IdempotencyMiddleware.KeyHeader, key } },
        Content = JsonContent.Create(new { category = "Supplies", description = "Boxes", amount = 12.5m }),
    };

    private static async Task<string?> CodeAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();

    [Fact]
    public async Task A_retried_write_happens_once_and_is_answered_the_same()
    {
        await using Api api = new();
        HttpClient client = await api.SignInAsync("ana");

        HttpResponseMessage first = await client.SendAsync(Expense("key-1"));
        HttpResponseMessage retry = await client.SendAsync(Expense("key-1"));

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        Assert.False(first.Headers.Contains(IdempotencyMiddleware.ReplayedHeader));
        Assert.True(retry.Headers.Contains(IdempotencyMiddleware.ReplayedHeader));
        Assert.Equal(await first.Content.ReadAsStringAsync(), await retry.Content.ReadAsStringAsync());
        await api.WithDbAsync(async db => Assert.Equal(1, await db.Expenses.CountAsync()));
    }

    [Fact]
    public async Task A_key_belongs_to_one_request_from_one_person()
    {
        await using Api api = new();
        HttpClient ana = await api.SignInAsync("ana");
        HttpClient ben = await api.SignInAsync("ben");
        await ana.SendAsync(Expense("key-1"));

        HttpResponseMessage otherPath = await ana.SendAsync(Expense("key-1", "/api/budgets"));
        HttpResponseMessage otherPerson = await ben.SendAsync(Expense("key-1"));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, otherPath.StatusCode);
        Assert.Equal("idempotency_key_reused", await CodeAsync(otherPath));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, otherPerson.StatusCode);
        await api.WithDbAsync(async db => Assert.Equal(1, await db.Expenses.CountAsync()));
    }

    [Fact]
    public async Task A_replay_is_refused_once_the_permission_is_gone()
    {
        await using Api api = new();
        HttpClient client = await api.SignInAsync("ana");
        Assert.Equal(HttpStatusCode.Created, (await client.SendAsync(Expense("key-1"))).StatusCode);
        await api.WithDbAsync(async db =>
        {
            (await db.OrganizationMembers.SingleAsync()).Role = OrganizationRole.Member;
            await db.SaveChangesAsync();
        });

        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(Expense("key-1"))).StatusCode);
    }

    [Fact]
    public async Task An_expired_answer_is_not_replayed()
    {
        await using Api api = new();
        HttpClient client = await api.SignInAsync("ana");
        await client.SendAsync(Expense("key-1"));
        await api.WithDbAsync(async db =>
        {
            (await db.IdempotencyRecords.SingleAsync()).ExpiresAt = DateTimeOffset.UtcNow.AddMinutes(-1);
            await db.SaveChangesAsync();
        });

        HttpResponseMessage later = await client.SendAsync(Expense("key-1"));

        Assert.Equal(HttpStatusCode.Created, later.StatusCode);
        Assert.False(later.Headers.Contains(IdempotencyMiddleware.ReplayedHeader));
        await api.WithDbAsync(async db =>
        {
            Assert.Equal(2, await db.Expenses.CountAsync());
            Assert.Equal(1, await db.IdempotencyRecords.CountAsync());
        });
    }

    [Fact]
    public async Task A_claim_in_flight_answers_409_until_it_times_out()
    {
        await using Api api = new();
        HttpClient client = await api.SignInAsync("ana");
        await client.SendAsync(Expense("key-1"));
        async Task ClaimedAsync(TimeSpan ago) => await api.WithDbAsync(async db =>
        {
            IdempotencyRecord record = await db.IdempotencyRecords.SingleAsync();
            record.CompletedAt = null;
            record.CreatedAt = DateTimeOffset.UtcNow - ago;
            await db.SaveChangesAsync();
        });

        await ClaimedAsync(TimeSpan.FromSeconds(30));
        HttpResponseMessage inFlight = await client.SendAsync(Expense("key-1"));
        await ClaimedAsync(IdempotencyMiddleware.ClaimTimeout);
        HttpResponseMessage abandoned = await client.SendAsync(Expense("key-1"));

        Assert.Equal(HttpStatusCode.Conflict, inFlight.StatusCode);
        Assert.Equal("request_in_flight", await CodeAsync(inFlight));
        Assert.Equal(HttpStatusCode.Created, abandoned.StatusCode);
    }

    [Fact]
    public async Task A_refused_write_leaves_the_key_free_for_the_corrected_one()
    {
        await using Api api = new();
        HttpClient client = await api.SignInAsync("ana");
        HttpRequestMessage wrong = Expense("key-1");
        wrong.Content = JsonContent.Create(new { category = "Supplies", description = "Boxes", amount = 0m });

        Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await client.SendAsync(Expense("key-1"))).StatusCode);
    }

    [Fact]
    public async Task A_shopper_never_claims_a_key()
    {
        await using Api api = new();
        await api.SignInAsync("ana");

        await api.CreateClient().SendAsync(Expense("key-1", "/api/storefront/cart/items"));
        HttpResponseMessage anonymous = await api.CreateClient().SendAsync(Expense("key-1"));

        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        await api.WithDbAsync(async db => Assert.Empty(await db.IdempotencyRecords.ToListAsync()));
    }

    [Fact]
    public async Task People_are_limited_each_on_their_own_and_told_when_to_return()
    {
        await using Api api = new(("RateLimiting:PermitLimit", "2"));
        HttpClient ana = await api.SignInAsync("ana");
        ana.DefaultRequestHeaders.Add("Origin", Origin);
        HttpClient ben = await api.SignInAsync("ben");

        for (int request = 0; request < 2; request++)
        {
            Assert.Equal(HttpStatusCode.OK, (await ana.GetAsync("/api/budgets/expenses")).StatusCode);
        }

        HttpResponseMessage refused = await ana.GetAsync("/api/budgets/expenses");

        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.Equal("application/problem+json", refused.Content.Headers.ContentType?.MediaType);
        Assert.Equal("rate_limited", await CodeAsync(refused));
        Assert.InRange(refused.Headers.RetryAfter!.Delta!.Value.TotalSeconds, 1, 60);
        // Without CORS headers a browser reports a network failure instead of the refusal.
        Assert.Equal(Origin, Assert.Single(refused.Headers.GetValues("Access-Control-Allow-Origin")));
        Assert.Equal(HttpStatusCode.OK, (await ben.GetAsync("/api/budgets/expenses")).StatusCode);
    }

    private static HttpClient Browser(Api api, string token)
    {
        HttpClient client = api.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    [Fact]
    public async Task Paired_browsers_behind_one_address_are_limited_each_on_their_own()
    {
        await using Api api = new(("RateLimiting:PermitLimit", "2"));
        HttpClient first = Browser(api, SyncSecrets.NewToken());
        HttpClient second = Browser(api, SyncSecrets.NewToken());

        for (int request = 0; request < 2; request++)
        {
            Assert.Equal(HttpStatusCode.OK, (await first.GetAsync("/health")).StatusCode);
        }

        HttpResponseMessage refused = await first.GetAsync("/health");

        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.InRange(refused.Headers.RetryAfter!.Delta!.Value.TotalSeconds, 1, 60);
        Assert.Equal(HttpStatusCode.OK, (await second.GetAsync("/health")).StatusCode);
        // Neither spends what the address has for callers without a token, nor does a token-like string buy a bucket.
        Assert.Equal(HttpStatusCode.OK, (await Browser(api, "hsa_short").GetAsync("/health")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await api.CreateClient().GetAsync("/health")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await api.CreateClient().GetAsync("/health")).StatusCode);
    }

    [Fact]
    public async Task Inventing_a_token_per_request_does_not_escape_the_limit()
    {
        await using Api api = new(("RateLimiting:PermitLimit", "1"), ("RateLimiting:AgentAddressPermitLimit", "3"));

        for (int request = 0; request < 3; request++)
        {
            Assert.Equal(HttpStatusCode.OK, (await Browser(api, SyncSecrets.NewToken()).GetAsync("/health")).StatusCode);
        }

        HttpResponseMessage refused = await Browser(api, SyncSecrets.NewToken()).GetAsync("/health");
        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.Equal("rate_limited", await CodeAsync(refused));
        Assert.Equal(HttpStatusCode.OK, (await api.CreateClient().GetAsync("/health")).StatusCode);
    }

    [Fact]
    public async Task The_storefront_has_its_own_allowance()
    {
        await using Api api = new(("RateLimiting:PermitLimit", "1"), ("RateLimiting:StorefrontPermitLimit", "3"));
        HttpClient client = api.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.GetAsync("/health")).StatusCode);

        for (int request = 0; request < 3; request++)
        {
            Assert.NotEqual(HttpStatusCode.TooManyRequests, (await client.GetAsync("/api/storefront/categories")).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.GetAsync("/api/storefront/categories")).StatusCode);
    }

    [Fact]
    public async Task The_address_is_the_one_the_proxy_saw_not_one_the_caller_wrote()
    {
        await using Api api = new(("RateLimiting:PermitLimit", "1"));
        HttpClient client = api.CreateClient();
        async Task<HttpStatusCode> FromAsync(string forwardedFor)
        {
            HttpRequestMessage request = new(HttpMethod.Get, "/health");
            request.Headers.Add("X-Forwarded-For", forwardedFor);
            return (await client.SendAsync(request)).StatusCode;
        }

        Assert.Equal(HttpStatusCode.OK, await FromAsync("203.0.113.1"));
        Assert.Equal(HttpStatusCode.OK, await FromAsync("203.0.113.2"));
        Assert.Equal(HttpStatusCode.TooManyRequests, await FromAsync("198.51.100.9, 203.0.113.1"));
    }
}
