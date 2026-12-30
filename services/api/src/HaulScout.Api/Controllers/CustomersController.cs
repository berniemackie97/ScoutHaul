using System.Net.Mail;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using HaulScout.Api.Authorization;
using HaulScout.Api.Mapping;
using HaulScout.Api.Services;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Api.Controllers;

[ApiController]
[Route("api/customers")]
[RequireOrganizationPermission(HaulScoutPermissions.ManageOrders)]
public sealed class CustomersController(HaulScoutDbContext db, ICurrentUserContext currentUser) : HaulScoutControllerBase
{
    /// <summary>Buyers from every channel — a storefront shopper (email) and an eBay/Depop buyer (username) are
    /// both customers here. Pass <paramref name="channel"/> to narrow to one platform.</summary>
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<CustomerSummaryDto>>> List(
        [FromQuery] string? search,
        [FromQuery] string? channel,
        CancellationToken cancellationToken)
    {
        IQueryable<Customer> query = db.Customers
            .Where(customer => customer.OrganizationId == currentUser.OrganizationId);

        if (!string.IsNullOrWhiteSpace(channel))
        {
            string wanted = channel.Trim();
            query = query.Where(customer => customer.ChannelIdentities.Any(identity => identity.Channel == wanted));
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            string term = search.Trim();
            query = query.Where(customer =>
                (customer.Email != null && EF.Functions.ILike(customer.Email, $"%{term}%"))
                || (customer.DisplayName != null && EF.Functions.ILike(customer.DisplayName, $"%{term}%"))
                || customer.ChannelIdentities.Any(identity => EF.Functions.ILike(identity.ExternalUserId, $"%{term}%")));
        }

        var customers = await query
            .OrderByDescending(customer => customer.CreatedAt)
            .ThenBy(customer => customer.Id)
            .Take(200)
            .Select(customer => new
            {
                customer.Id,
                customer.Email,
                customer.DisplayName,
                customer.Phone,
                customer.AcceptsMarketing,
                customer.StoreCreditBalance,
                OrderCount = customer.Orders.Count(),
                LifetimeSpend = customer.Orders
                    .Where(order => order.PaymentStatus == PaymentStatus.Paid)
                    .Sum(order => order.GrandTotal),
                customer.CreatedAt,
                LastOrderAt = customer.Orders.Max(order => (DateTimeOffset?)order.CreatedAt),
                Channels = customer.ChannelIdentities.Select(identity => identity.Channel).ToList(),
            })
            .ToListAsync(cancellationToken);

        return customers.ConvertAll(customer => new CustomerSummaryDto(
            customer.Id,
            customer.Email,
            customer.DisplayName,
            customer.Phone,
            customer.AcceptsMarketing,
            customer.StoreCreditBalance,
            customer.OrderCount,
            customer.LifetimeSpend,
            customer.CreatedAt,
            customer.LastOrderAt,
            customer.Channels.Distinct().Order().ToList()));
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<CustomerDetailDto>> Get(Guid id, CancellationToken cancellationToken)
    {
        Customer? customer = await Detailed().AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);

        return customer is null ? NotFound() : customer.ToDetailDto();
    }

    /// <summary>
    /// Corrects a customer's own details. Customers are created by checkout and by imports, so the
    /// details arrive as the platform spelled them and were previously impossible to fix.
    ///
    /// Store credit and the auth link are not editable here: credit is money and moves only through a
    /// credit entry, and the auth link is what identifies the account rather than describes it.
    /// </summary>
    [HttpPut("{id:guid}")]
    public async Task<ActionResult<CustomerDetailDto>> Update(
        Guid id,
        UpdateCustomerRequest request,
        CancellationToken cancellationToken)
    {
        Customer? customer = await Detailed()
            .SingleOrDefaultAsync(item => item.Id == id && item.OrganizationId == currentUser.OrganizationId, cancellationToken);
        if (customer is null)
        {
            return Missing();
        }

        string? email = Trim(request.Email);
        if (email is not null && !MailAddress.TryCreate(email, out _))
        {
            return Invalid("Enter a valid email address.");
        }

        // Email is unique per organization. Checking here turns a would-be 500 from the unique index
        // into an explanation the operator can act on — usually "these are the same person", which is
        // a merge, not an edit.
        if (email is not null
            && !string.Equals(email, customer.Email, StringComparison.OrdinalIgnoreCase)
            && await db.Customers.AnyAsync(
                other => other.OrganizationId == currentUser.OrganizationId
                    && other.Id != customer.Id
                    && other.Email != null
                    && other.Email.ToLower() == email.ToLower(),
                cancellationToken))
        {
            return Blocked("Another customer already uses that email address.");
        }

        customer.DisplayName = Trim(request.DisplayName);
        customer.Email = email;
        customer.Phone = Trim(request.Phone);
        customer.AcceptsMarketing = request.AcceptsMarketing;

        await db.SaveChangesAsync(cancellationToken);
        return customer.ToDetailDto();
    }

    /// <summary>A customer with everything the detail shows. Each collection is read on its own: joined, addresses
    /// times channels times order lines would come back.</summary>
    private IQueryable<Customer> Detailed() => db.Customers
        .Include(item => item.Addresses)
        .Include(item => item.ChannelIdentities)
        .Include(item => item.Orders)
            .ThenInclude(order => order.Lines)
        .AsSplitQuery();

    private static string? Trim(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
