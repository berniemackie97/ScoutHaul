using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Services;
using HaulScout.Application.Contracts;
using HaulScout.Application.Storefront;

namespace HaulScout.Api.Controllers;

/// <summary>
/// Public, anonymous storefront catalog consumed by the Next.js storefront. Serves ACTIVE StoreListings — the shelf
/// that follows the inventory automatically: marking an item Listed creates/activates its listing, moving it out
/// retires it. The ids and slugs here are LISTING ids, the same id space the cart and checkout consume, so one
/// identifier travels from browse to paid order. Only a safe subset of fields is exposed — never cost, supplier, or
/// internal data.
/// </summary>
[ApiController]
[Route("api/storefront")]
[AllowAnonymous]
public sealed class StorefrontController(StorefrontStoreResolver resolver, StorefrontCatalogService catalog) : HaulScoutControllerBase
{
    /// <summary>One page of the shelf. <paramref name="sort"/> is featured (the default), newest, price_asc or price_desc.</summary>
    [HttpGet("listings")]
    public async Task<ActionResult<StorefrontPageDto<StorefrontListingDto>>> Browse(
        [FromQuery] string? category,
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 24,
        [FromQuery] decimal? maxPrice = null,
        [FromQuery] bool? featured = null,
        [FromQuery] string? sort = null,
        CancellationToken cancellationToken = default)
    {
        if (await resolver.ResolveAsync(Request, cancellationToken) is not Guid organizationId)
        {
            return Invalid("Unknown store.");
        }

        return await catalog.BrowseAsync(
            organizationId, category, search, page, pageSize, maxPrice, featured, sort, cancellationToken);
    }

    [HttpGet("listings/{slug}")]
    public async Task<ActionResult<StorefrontListingDetailDto>> Detail(string slug, CancellationToken cancellationToken)
    {
        if (await resolver.ResolveAsync(Request, cancellationToken) is not Guid organizationId)
        {
            return Invalid("Unknown store.");
        }

        StorefrontListingDetailDto? detail = await catalog.FindDetailAsync(organizationId, slug, cancellationToken);
        return detail is null ? NotFound() : detail;
    }

    [HttpGet("categories")]
    public async Task<ActionResult<IReadOnlyList<StoreCategoryDto>>> Categories(CancellationToken cancellationToken)
    {
        if (await resolver.ResolveAsync(Request, cancellationToken) is not Guid organizationId)
        {
            return Invalid("Unknown store.");
        }

        return Ok(await catalog.ListCategoriesAsync(organizationId, cancellationToken));
    }

    /// <summary>Public image, addressed by unguessable photo id and fetched WITHOUT the store header — Next/Image
    /// and browsers request it directly. Visibility follows the item's listing, decided in the catalog service on
    /// every request; a browser holding the current copy gets a 304 without the image being read again.</summary>
    [HttpGet("photos/{photoId:guid}")]
    public async Task<IActionResult> Photo(Guid photoId, [FromQuery] string? size, CancellationToken cancellationToken)
    {
        bool full = string.Equals(size, "full", StringComparison.OrdinalIgnoreCase);
        return await ServePhotoAsync(await catalog.FindPublicPhotoAsync(photoId, full, cancellationToken), "public, no-cache", cancellationToken);
    }
}
