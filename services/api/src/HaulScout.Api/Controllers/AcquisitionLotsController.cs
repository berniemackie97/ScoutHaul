using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Authorization;
using HaulScout.Api.Services;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;

namespace HaulScout.Api.Controllers;

[ApiController]
[Route("api/acquisition-lots")]
[RequireOrganizationPermission(HaulScoutPermissions.ManageFinance)]
public sealed class AcquisitionLotsController(
    AcquisitionLotQueryService queries,
    AcquisitionLotWorkflowService lots) : HaulScoutControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<AcquisitionLotDto>>> List(CancellationToken cancellationToken) =>
        (await queries.ListAsync(cancellationToken)).ToArray();

    /// <summary>A searchable, paged page of lots plus the money position across all of them.</summary>
    [HttpGet("browse")]
    public async Task<ActionResult<AcquisitionLotListDto>> Browse(
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        CancellationToken cancellationToken = default) =>
        await queries.BrowseAsync(search, page, pageSize, cancellationToken);

    /// <summary>Spend per source, over every lot.</summary>
    [HttpGet("suppliers")]
    public async Task<ActionResult<SupplierRollupListDto>> Suppliers(CancellationToken cancellationToken) =>
        await queries.SuppliersAsync(cancellationToken);

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<AcquisitionLotDto>> Get(Guid id, CancellationToken cancellationToken)
    {
        AcquisitionLotDto? lot = await queries.GetAsync(id, cancellationToken);
        return lot is null ? NotFound() : lot;
    }

    [HttpPost]
    public async Task<ActionResult<AcquisitionLotDto>> Create(UpsertAcquisitionLotRequest request, CancellationToken cancellationToken) =>
        ToActionResult(
            await lots.CreateAsync(request, cancellationToken),
            value => CreatedAtAction(nameof(Get), new { id = value.Id }, value));

    [HttpPut("{id:guid}")]
    public async Task<ActionResult<AcquisitionLotDto>> Update(Guid id, UpsertAcquisitionLotRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await lots.UpdateAsync(id, request, cancellationToken));

    /// <summary>Adds new draft items, existing items, or both, then re-allocates landed cost across everything the lot holds.</summary>
    [HttpPost("{id:guid}/items")]
    public async Task<ActionResult<AcquisitionLotDto>> AddItems(Guid id, AddLotItemsRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await lots.AddItemsAsync(id, request, cancellationToken));
}
