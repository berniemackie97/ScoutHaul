using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Authorization;
using HaulScout.Application.Channels;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;

namespace HaulScout.Api.Controllers;

/// <summary>Where items are and are not listed, and the changes approved for a person to finish on a marketplace.</summary>
[ApiController]
[Route("api/channel-coverage")]
[RequireOrganizationPermission(HaulScoutPermissions.ManageListings)]
public sealed class ChannelCoverageController(ChannelCoverageService coverage, ListingTaskService tasks) : HaulScoutControllerBase
{
    [HttpGet]
    public async Task<ActionResult<ChannelCoverageDto>> Browse(
        [FromQuery] Guid? accountId,
        [FromQuery] string? search,
        CancellationToken cancellationToken,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25) =>
        ToActionResult(await coverage.BrowseAsync(accountId, search, page, pageSize, cancellationToken));

    [HttpGet("items/{itemId:guid}")]
    public async Task<ActionResult<CoverageItemDto>> ForItem(Guid itemId, CancellationToken cancellationToken) =>
        ToActionResult(await coverage.ForItemAsync(itemId, cancellationToken));

    [HttpGet("items/{itemId:guid}/accounts/{accountId:guid}/candidates")]
    public async Task<ActionResult<IReadOnlyList<CoverageCandidateDto>>> Candidates(Guid itemId, Guid accountId, CancellationToken cancellationToken) =>
        ToActionResult(await coverage.CandidatesAsync(itemId, accountId, cancellationToken));

    [HttpPost("decisions")]
    public async Task<ActionResult<DecideCoverageResultDto>> Decide(DecideCoverageRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await coverage.DecideAsync(request, cancellationToken));

    [HttpGet("~/api/listing-tasks")]
    public async Task<ActionResult<IReadOnlyList<ListingTaskDto>>> Tasks(CancellationToken cancellationToken) =>
        Ok(await tasks.ListPendingAsync(cancellationToken));

    [HttpPost("~/api/listing-tasks")]
    public async Task<ActionResult<ApproveListingTasksResultDto>> Approve(ApproveListingTasksRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await tasks.ApproveAsync(request, cancellationToken));

    [HttpPost("~/api/listing-tasks/{taskId:guid}/cancel")]
    public async Task<ActionResult<ListingTaskDto>> Cancel(Guid taskId, CancellationToken cancellationToken) =>
        ToActionResult(await tasks.CancelAsync(taskId, cancellationToken));
}
