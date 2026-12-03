using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Authorization;
using HaulScout.Application.Channels;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;

namespace HaulScout.Api.Controllers;

/// <summary>Approved listing changes, as the paired browser works through them. It submits nothing: a person does.</summary>
[ApiController]
[Route("api/sync/agent/listing-tasks")]
[RequireSyncAgent]
public sealed class ListingTaskAgentController(ListingTaskAgentService tasks) : HaulScoutControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ListingTaskDto>>> List(CancellationToken cancellationToken) =>
        ToActionResult(await tasks.ListAsync(cancellationToken));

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
