using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Authorization;
using HaulScout.Application.Channels;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Organizations;
using HaulScout.Application.Security;

namespace HaulScout.Api.Controllers;

/// <summary>Approved listing changes and zero-cost evaluation bridge for paired browser & CLI agents.</summary>
[ApiController]
[Route("api/sync/agent/listing-tasks")]
[RequireSyncAgent]
public sealed class ListingTaskAgentController(
    ListingTaskAgentService tasks,
    InventoryEvaluationService evaluation,
    ICurrentUserContext currentUser,
    IOrganizationAuthorizer access) : HaulScoutControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ListingTaskDto>>> List(CancellationToken cancellationToken) =>
        ToActionResult(await tasks.ListAsync(cancellationToken));

    [HttpGet("~/api/sync/agent/evaluation")]
    public async Task<ActionResult<InventoryEvaluationResponseDto>> Evaluate(
        [FromQuery] int minAgeDays = InventoryEvaluationService.DefaultMinAgeDays,
        [FromQuery] bool includeAll = false,
        [FromQuery] int maxItems = InventoryEvaluationService.DefaultMaxItems,
        CancellationToken cancellationToken = default)
    {
        if (!await access.HasPermission(currentUser.OrganizationId, HaulScoutPermissions.ManageListings, cancellationToken))
        {
            return Invalid("The person who paired this agent can no longer manage listings.", "sync_not_permitted");
        }

        return Ok(await evaluation.EvaluateAsync(minAgeDays, includeAll, maxItems, cancellationToken));
    }

    [HttpGet("~/api/sync/agent/evaluation/prompt")]
    public async Task<ActionResult<WorkflowPromptDto>> Prompt(
        [FromQuery] string focus = "full-audit",
        [FromQuery] int minAgeDays = InventoryEvaluationService.DefaultMinAgeDays,
        CancellationToken cancellationToken = default)
    {
        if (!await access.HasPermission(currentUser.OrganizationId, HaulScoutPermissions.ManageListings, cancellationToken))
        {
            return Invalid("The person who paired this agent can no longer manage listings.", "sync_not_permitted");
        }

        return Ok(await evaluation.BuildPromptAsync(focus, minAgeDays, cancellationToken));
    }

    [HttpPost("~/api/sync/agent/evaluation/proposals")]
    public async Task<ActionResult<ApplyEvaluationProposalsResultDto>> ApplyProposals(
        ApplyEvaluationProposalsRequest request,
        CancellationToken cancellationToken)
    {
        if (!await access.HasPermission(currentUser.OrganizationId, HaulScoutPermissions.ManageListings, cancellationToken))
        {
            return Invalid("The person who paired this agent can no longer manage listings.", "sync_not_permitted");
        }

        return ToActionResult(await evaluation.ApplyProposalsAsync(request, cancellationToken));
    }

    [HttpPost("~/api/sync/agent/evaluation/refresh")]
    public async Task<ActionResult<RefreshEvaluationResultDto>> RefreshEvaluation(CancellationToken cancellationToken)
    {
        if (!await access.HasPermission(currentUser.OrganizationId, HaulScoutPermissions.ManageListings, cancellationToken))
        {
            return Invalid("The person who paired this agent can no longer manage listings.", "sync_not_permitted");
        }

        return Ok(await evaluation.RefreshRecommendationsAsync(cancellationToken));
    }

    [HttpPost("{taskId:guid}/open")]
    public async Task<ActionResult<AgentListingTaskDto>> Open(Guid taskId, OpenListingTaskRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await tasks.OpenAsync(taskId, request, cancellationToken));

    [HttpPost("{taskId:guid}/complete")]
    public async Task<ActionResult<ListingTaskDto>> Complete(Guid taskId, CompleteListingTaskRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await tasks.CompleteAsync(taskId, request, cancellationToken));

    [HttpPost("{taskId:guid}/release")]
    public async Task<ActionResult<ListingTaskDto>> Release(Guid taskId, ReleaseListingTaskRequest request, CancellationToken cancellationToken) =>
        ToActionResult(await tasks.ReleaseAsync(taskId, request, cancellationToken));

    [HttpGet("{taskId:guid}/photos/{photoId:guid}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Photo(Guid taskId, Guid photoId, CancellationToken cancellationToken)
    {
        PhotoBytes? photo = await tasks.PhotoAsync(taskId, photoId, cancellationToken);
        return photo is null ? NotFound() : File(photo.Bytes, photo.ContentType);
    }
}
