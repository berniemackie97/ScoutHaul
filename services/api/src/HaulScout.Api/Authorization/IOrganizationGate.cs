namespace HaulScout.Api.Authorization;

/// <summary>
/// Marks an endpoint whose caller acts for an organization, so middleware ahead of the MVC filters can tell it from
/// an anonymous or shopper endpoint without restating the list of attributes.
/// </summary>
public interface IOrganizationGate
{
    /// <summary>The permission the gate demands, or null when membership is enough.</summary>
    string? RequiredPermission { get; }
}
