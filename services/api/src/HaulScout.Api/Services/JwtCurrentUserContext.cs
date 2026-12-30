using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Authentication;
using HaulScout.Application.Common;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Services;

public sealed class JwtCurrentUserContext(IHttpContextAccessor httpContextAccessor, HaulScoutDbContext db, ITenantContext tenant) : ICurrentUserContext
{
    private const string OrganizationHeader = "X-HaulScout-Organization-Id";
    private ResolvedUserContext? resolved;

    public Guid OrganizationId => resolved?.OrganizationId
        ?? throw new InvalidOperationException("The current user has no active organization. Create or join one first.");

    public Guid? ActiveOrganizationId => resolved?.OrganizationId;

    public Guid UserId => resolved?.UserId
        ?? throw new InvalidOperationException("ResolveAsync must be called before accessing UserId.");

    public static bool HasAuthenticatedPrincipal(ClaimsPrincipal? user)
    {
        return user?.Identity?.IsAuthenticated == true;
    }

    public async Task ResolveAsync()
    {
        if (resolved is not null)
        {
            return;
        }

        ClaimsPrincipal claims = httpContextAccessor.HttpContext?.User
            ?? throw new UnauthorizedAccessException("Authenticated user context is unavailable.");

        if (!HasAuthenticatedPrincipal(claims))
        {
            throw new UnauthorizedAccessException("Authenticated user context is unavailable.");
        }

        // A paired browser acts as the member who paired it. Its token was matched, and that
        // membership checked, by the device-token handler on this same request.
        if (claims.Identity?.AuthenticationType == SyncAgentAuthDefaults.Scheme)
        {
            Guid agentOrganization = Guid.Parse(ReadRequiredClaim(claims, SyncAgentAuthDefaults.OrganizationIdClaim));
            Guid agentUser = Guid.Parse(ReadRequiredClaim(claims, SyncAgentAuthDefaults.UserIdClaim));
            tenant.SetOrganization(agentOrganization);
            resolved = new ResolvedUserContext(agentOrganization, agentUser);
            return;
        }

        string externalSubject = ReadRequiredClaim(claims, ClaimTypes.NameIdentifier, "sub");
        string email = NormalizeEmail(ReadClaim(claims, ClaimTypes.Email, "email"), externalSubject);
        string displayName = TrimTo(ReadClaim(claims, ClaimTypes.Name, "name", "full_name") ?? email.Split('@')[0], 160);

        AppUser appUser = await ResolveUserAsync(externalSubject, email, displayName);
        Guid? requestedOrganizationId = ReadGuidHeader(OrganizationHeader);
        OrganizationMember? membership = await ResolveMembershipAsync(appUser, requestedOrganizationId);

        await db.SaveChangesAsync();
        if (membership is not null)
        {
            tenant.SetOrganization(membership.OrganizationId);
        }
        resolved = new ResolvedUserContext(membership?.OrganizationId, appUser.Id);
    }

    private async Task<AppUser> ResolveUserAsync(string externalSubject, string email, string displayName)
    {
        string providerSubject = $"supabase:{externalSubject}";
        AppUser? appUser = await db.Users
            .Include(item => item.ExternalAccounts)
            .SingleOrDefaultAsync(item => item.ExternalSubject == providerSubject);
        bool hasAccount = appUser?.ExternalAccounts.Any(item =>
            item.Provider == "supabase" && item.ProviderAccountId == externalSubject) == true;

        if (appUser is null)
        {
            appUser = await db.ExternalAuthAccounts
                .Where(item => item.Provider == "supabase" && item.ProviderAccountId == externalSubject)
                .Select(item => item.User)
                .SingleOrDefaultAsync();
            hasAccount = appUser is not null;
        }

        appUser ??= await db.Users.SingleOrDefaultAsync(item => item.Email == email);

        if (appUser is null)
        {
            appUser = new AppUser
            {
                ExternalSubject = providerSubject,
                Email = email,
                DisplayName = displayName
            };
            db.Users.Add(appUser);
        }
        else
        {
            appUser.ExternalSubject ??= providerSubject;
            appUser.Email = email;
            appUser.DisplayName = displayName;
        }

        // Asked of the database only when the user came back without the link, which may belong to someone else's row.
        if (!hasAccount && !await db.ExternalAuthAccounts.AnyAsync(item =>
            item.Provider == "supabase" && item.ProviderAccountId == externalSubject))
        {
            db.ExternalAuthAccounts.Add(new ExternalAuthAccount
            {
                UserId = appUser.Id,
                Provider = "supabase",
                ProviderAccountId = externalSubject,
                Email = email,
                DisplayName = displayName
            });
        }

        return appUser;
    }

    private async Task<OrganizationMember?> ResolveMembershipAsync(AppUser appUser, Guid? requestedOrganizationId)
    {
        if (requestedOrganizationId is not null)
        {
            OrganizationMember? requestedMembership = await db.OrganizationMembers.SingleOrDefaultAsync(item =>
                item.OrganizationId == requestedOrganizationId.Value && item.UserId == appUser.Id);

            if (requestedMembership is null)
            {
                throw new UnauthorizedAccessException("User is not a member of the requested organization.");
            }

            return requestedMembership;
        }

        OrganizationMember? existingMembership = await db.OrganizationMembers
            .Where(item => item.UserId == appUser.Id)
            .OrderBy(item => item.JoinedAt)
            .FirstOrDefaultAsync();

        // No membership: the user is org-less and must onboard — create an organization
        // (becoming Owner) or redeem an invite. We deliberately do NOT auto-create a personal
        // workspace here; that was the source of the fragmented "name's workspace" orgs.
        return existingMembership;
    }

    private static string? ReadClaim(ClaimsPrincipal? user, params string[] claimTypes)
    {
        foreach (string claimType in claimTypes)
        {
            string? value = user?.FindFirst(claimType)?.Value;
            if (!string.IsNullOrWhiteSpace(value))
            {
                return value.Trim();
            }
        }

        return null;
    }

    private static string ReadRequiredClaim(ClaimsPrincipal? user, params string[] claimTypes)
    {
        return ReadClaim(user, claimTypes)
            ?? throw new UnauthorizedAccessException($"Missing '{claimTypes[0]}' claim in JWT token.");
    }

    private Guid? ReadGuidHeader(string header)
    {
        string? value = httpContextAccessor.HttpContext?.Request.Headers[header].FirstOrDefault();
        return Guid.TryParse(value, out Guid id) ? id : null;
    }

    private static string NormalizeEmail(string? email, string externalSubject)
    {
        return !string.IsNullOrWhiteSpace(email)
            ? TrimTo(email.Trim().ToLowerInvariant(), 320)
            : $"user-{externalSubject}@auth.scouthaul.local";
    }

    private static string TrimTo(string value, int maxLength)
    {
        return value.Length <= maxLength ? value : value[..maxLength];
    }

    private sealed record ResolvedUserContext(Guid? OrganizationId, Guid UserId);
}
