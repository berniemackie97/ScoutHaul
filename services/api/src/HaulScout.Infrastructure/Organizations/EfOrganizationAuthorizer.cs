using Microsoft.EntityFrameworkCore;
using HaulScout.Application.Organizations;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Infrastructure.Organizations;

public sealed class EfOrganizationAuthorizer(HaulScoutDbContext db, ICurrentUserContext currentUser) : IOrganizationAuthorizer
{
    // One request asks about the same membership many times. A miss is not kept: joining an organization mid-request
    // has to be seen.
    private readonly Dictionary<(Guid Organization, Guid User), OrganizationMember> memberships = [];

    public async Task RequirePermission(Guid organizationId, string permission, CancellationToken cancellationToken)
    {
        OrganizationMember membership = await LoadMembership(organizationId, cancellationToken);

        if (HasPermission(membership, permission))
        {
            return;
        }

        throw new UnauthorizedAccessException($"Missing required permission '{permission}'.");
    }

    public async Task<bool> HasPermission(Guid organizationId, string permission, CancellationToken cancellationToken)
    {
        // A caller who is not a member of the organization at all holds nothing here, which is an
        // answer rather than an error — the section is simply left out of what they are shown.
        OrganizationMember? membership = await FindMembership(organizationId, cancellationToken);
        return membership is not null && HasPermission(membership, permission);
    }

    public async Task<IReadOnlyList<string>> ListPermissions(Guid organizationId, CancellationToken cancellationToken)
    {
        OrganizationMember? membership = await FindMembership(organizationId, cancellationToken);
        return membership is null ? [] : HaulScoutPermissions.All.Where(permission => HasPermission(membership, permission)).ToArray();
    }

    public async Task RequireOwner(Guid organizationId, CancellationToken cancellationToken)
    {
        OrganizationMember membership = await LoadMembership(organizationId, cancellationToken);

        if (membership.Role == OrganizationRole.Owner || membership.RoleDefinition?.IsOwnerRole == true)
        {
            return;
        }

        throw new UnauthorizedAccessException("Only an owner can perform this action.");
    }

    private async Task<OrganizationMember> LoadMembership(Guid organizationId, CancellationToken cancellationToken) =>
        await FindMembership(organizationId, cancellationToken)
            ?? throw new UnauthorizedAccessException("User is not a member of this organization.");

    private async Task<OrganizationMember?> FindMembership(Guid organizationId, CancellationToken cancellationToken)
    {
        await currentUser.ResolveAsync();
        (Guid, Guid) key = (organizationId, currentUser.UserId);
        if (memberships.TryGetValue(key, out OrganizationMember? known))
        {
            return known;
        }

        OrganizationMember? membership = await db.OrganizationMembers
            .Include(item => item.RoleDefinition)
                .ThenInclude(role => role!.Permissions)
            .SingleOrDefaultAsync(
                item => item.OrganizationId == organizationId && item.UserId == currentUser.UserId,
                cancellationToken);
        if (membership is not null)
        {
            memberships[key] = membership;
        }

        return membership;
    }

    private static bool HasPermission(OrganizationMember membership, string permission)
    {
        if (membership.Role == OrganizationRole.Owner || membership.RoleDefinition?.IsOwnerRole == true)
        {
            return true;
        }

        return membership.RoleDefinition?.Permissions.Any(item => item.Permission == permission) == true;
    }
}
