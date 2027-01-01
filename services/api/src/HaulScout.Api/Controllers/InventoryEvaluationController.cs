using Microsoft.AspNetCore.Mvc;
using HaulScout.Api.Authorization;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;

namespace HaulScout.Api.Controllers;

/// <summary>
/// Zero-API-cost inventory evaluation, configurable guardrails policy, persistent vetted recommendation queue,
/// and external-agent proposal bridge (Claude, Gemini, ChatGPT, Grok).
/// </summary>
[ApiController]
[Route("api/inventory/evaluation")]
[RequireOrganizationPermission(HaulScoutPermissions.ManageListings)]
public sealed class InventoryEvaluationController(InventoryEvaluationService evaluation) : HaulScoutControllerBase
{
    [HttpGet]
    public async Task<ActionResult<InventoryEvaluationResponseDto>> Evaluate(
        [FromQuery] int minAgeDays = InventoryEvaluationService.DefaultMinAgeDays,
        [FromQuery] bool includeAll = false,
        [FromQuery] int maxItems = InventoryEvaluationService.DefaultMaxItems,
        CancellationToken cancellationToken = default) =>
        Ok(await evaluation.EvaluateAsync(minAgeDays, includeAll, maxItems, cancellationToken));

    [HttpGet("items/{itemId:guid}")]
    public async Task<ActionResult<IReadOnlyList<InventoryRecommendationDto>>> ForItem(
        Guid itemId,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.ForItemAsync(itemId, cancellationToken));

    [HttpGet("prompt")]
    public async Task<ActionResult<WorkflowPromptDto>> Prompt(
        [FromQuery] string focus = "full-audit",
        [FromQuery] int minAgeDays = InventoryEvaluationService.DefaultMinAgeDays,
        CancellationToken cancellationToken = default) =>
        Ok(await evaluation.BuildPromptAsync(focus, minAgeDays, cancellationToken));

    [HttpGet("tasks")]
    public async Task<ActionResult<IReadOnlyList<EvaluationTaskOutcomeDto>>> RecentTasks(CancellationToken cancellationToken) =>
        Ok(await evaluation.RecentTasksAsync(cancellationToken));

    [HttpPost("refresh")]
    public async Task<ActionResult<RefreshEvaluationResultDto>> Refresh(CancellationToken cancellationToken) =>
        Ok(await evaluation.RefreshRecommendationsAsync(cancellationToken));

    [HttpPost("recommendations/batch-triage")]
    public async Task<ActionResult<BatchTriageRecommendationsResultDto>> BatchTriage(
        BatchTriageRecommendationsRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.BatchTriageAsync(request, cancellationToken));

    [HttpPut("policy")]
    public async Task<ActionResult<InventoryEvaluationPolicyDto>> UpdatePolicy(
        UpdateEvaluationPolicyRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.UpdatePolicyAsync(request, cancellationToken));

    [HttpPost("proposals")]
    public async Task<ActionResult<ApplyEvaluationProposalsResultDto>> ApplyProposals(
        ApplyEvaluationProposalsRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.ApplyProposalsAsync(request, cancellationToken));

    [HttpPost("recommendations/{id:guid}/approve")]
    public async Task<ActionResult<ListingTaskDto>> ApproveRecommendation(
        Guid id,
        ApproveRecommendationRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.ApproveRecommendationAsync(id, request, cancellationToken));

    [HttpPost("recommendations/approve-bulk")]
    public async Task<ActionResult<BulkApproveRecommendationsResultDto>> BulkApprove(
        BulkApproveRecommendationsRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.BulkApproveRecommendationsAsync(request, cancellationToken));

    [HttpPost("recommendations/{id:guid}/dismiss")]
    public async Task<IActionResult> DismissRecommendation(
        Guid id,
        DismissRecommendationRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.DismissRecommendationAsync(id, request, cancellationToken));

    [HttpPost("recommendations/{id:guid}/snooze")]
    public async Task<IActionResult> SnoozeRecommendation(
        Guid id,
        SnoozeRecommendationRequest request,
        CancellationToken cancellationToken) =>
        ToActionResult(await evaluation.SnoozeRecommendationAsync(id, request, cancellationToken));
}
