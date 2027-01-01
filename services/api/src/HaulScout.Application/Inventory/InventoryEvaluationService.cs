using System.Text.Json;
using HaulScout.Application.Channels;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Security;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Application.Inventory;

/// <summary>
/// High-performance, zero-API-cost inventory evaluation orchestration, persistent vetted recommendation queue,
/// and external subscription-agent bridge. Pure financial/vetting math lives in <see cref="EvaluationGuardrails"/>
/// and on-demand prompt construction lives in <see cref="EvaluationPromptBuilder"/>.
/// </summary>
public sealed class InventoryEvaluationService(
    IInventoryEvaluationStore store,
    IChannelCoverageStore coverageStore,
    ListingTaskService listingTasks,
    ICurrentUserContext currentUser,
    TimeProvider clock)
{
    public const int DefaultMinAgeDays = 0;
    public const int DefaultMaxItems = 100;
    public const int MaxAllowedItems = 250;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false,
    };

    public async Task<InventoryEvaluationResponseDto> EvaluateAsync(
        int minAgeDays = DefaultMinAgeDays,
        bool includeAll = false,
        int maxItems = DefaultMaxItems,
        CancellationToken cancellationToken = default)
    {
        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        minAgeDays = Math.Clamp(minAgeDays, 0, 3650);
        maxItems = Math.Clamp(maxItems, 1, MaxAllowedItems);

        EvaluationContext ctx = await LoadContextAsync(organizationId, now, trackRecommendations: false, cancellationToken);
        List<InventoryEvaluationItemDto> evaluated = [];
        int fresh = 0, aging = 0, stale = 0, aged = 0;
        int totalGaps = 0, suggestedDrops = 0, suggestedPosts = 0, suggestedDelists = 0;
        decimal capitalTiedUp = 0m;

        foreach (InventoryItem item in ctx.Inventory)
        {
            InventoryEvaluationItemDto dto = EvaluateItem(item, ctx, now);
            switch (dto.AgeBucket)
            {
                case InventoryAgeBucket.Fresh: fresh++; break;
                case InventoryAgeBucket.Aging: aging++; break;
                case InventoryAgeBucket.Stale: stale++; break;
                case InventoryAgeBucket.Aged: aged++; break;
            }

            capitalTiedUp += item.PurchasePrice ?? 0m;
            totalGaps += dto.MissingAccountIds.Count;
            suggestedDrops += dto.Suggestions.Count(s => s.Action == ListingTaskAction.Update && s.Category == RecommendationCategory.Pricing);
            suggestedPosts += dto.Suggestions.Count(s => s.Action == ListingTaskAction.Post);
            suggestedDelists += dto.Suggestions.Count(s => s.Action == ListingTaskAction.Delist);

            if (includeAll || dto.DaysListed >= minAgeDays || dto.Suggestions.Count > 0)
            {
                evaluated.Add(dto);
            }
        }

        List<InventoryEvaluationItemDto> orderedItems = evaluated
            .OrderByDescending(item => item.Suggestions.Count(s => s.Priority == "High"))
            .ThenByDescending(item => item.DaysListed)
            .ThenByDescending(item => item.Suggestions.Count)
            .Take(maxItems)
            .ToList();

        List<InventoryRecommendationDto> pendingRecs = ctx.Recommendations
            .Where(rec => rec.Status == RecommendationStatus.PendingReview
                || (rec.Status == RecommendationStatus.Snoozed && rec.SnoozedUntil <= now))
            .OrderByDescending(rec => PriorityRank(rec.Priority))
            .ThenByDescending(rec => rec.ConfidenceScore)
            .ThenByDescending(rec => rec.CreatedAt)
            .Select(rec => DescribeRecommendation(rec, ctx.Policy, ctx.AnalysesByItem.GetValueOrDefault(rec.InventoryItemId), now))
            .ToList();

        List<EvaluationTaskOutcomeDto> recentTasks = ctx.RecentTasks
            .OrderByDescending(task => task.ApprovedAt)
            .Take(60)
            .Select(DescribeTaskOutcome)
            .ToList();

        int completed30d = ctx.RecentTasks.Count(t => t.Status == ListingTaskStatus.Done && t.FinishedAt >= now.AddDays(-30));
        int soldAfter30d = ctx.RecentTasks.Count(t =>
            t.Status == ListingTaskStatus.Done
            && t.FinishedAt >= now.AddDays(-30)
            && t.InventoryItem?.SoldAt is DateTimeOffset soldAt
            && soldAt >= t.FinishedAt);

        InventoryEvaluationSummaryDto summary = new(
            ctx.Inventory.Count,
            fresh,
            aging,
            stale,
            aged,
            totalGaps,
            suggestedDrops,
            suggestedPosts,
            suggestedDelists,
            Math.Round(capitalTiedUp, 2),
            pendingRecs.Count,
            pendingRecs.Count(r => r.VettingPassed),
            pendingRecs.Count(r => !r.VettingPassed),
            completed30d,
            soldAfter30d);

        // Return lightweight workflow metadata on overview loads; full prompt payloads are fetched on demand.
        IReadOnlyList<WorkflowPromptDto> promptMeta = EvaluationPromptBuilder.MetadataOnly(orderedItems, ctx.Policy);

        return new InventoryEvaluationResponseDto(
            now,
            summary,
            ctx.AccountSummaries,
            orderedItems,
            string.Empty,
            DescribePolicy(ctx.Policy),
            pendingRecs,
            recentTasks,
            promptMeta);
    }

    /// <summary>Builds one focused zero-API-cost workflow prompt on demand (keeps overview responses fast and lean).</summary>
    public async Task<WorkflowPromptDto> BuildPromptAsync(
        string focus = "full-audit",
        int minAgeDays = DefaultMinAgeDays,
        CancellationToken cancellationToken = default)
    {
        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        EvaluationContext ctx = await LoadContextAsync(organizationId, now, trackRecommendations: false, cancellationToken);
        List<InventoryEvaluationItemDto> items = ctx.Inventory
            .Select(item => EvaluateItem(item, ctx, now))
            .Where(item => item.DaysListed >= minAgeDays || item.Suggestions.Count > 0)
            .OrderByDescending(item => item.Suggestions.Count(s => s.Priority == "High"))
            .ThenByDescending(item => item.DaysListed)
            .ToList();

        return EvaluationPromptBuilder.BuildForFocus(focus, ctx.AccountSummaries, items, ctx.Policy, ctx.Velocities);
    }

    /// <summary>Lightweight recent listing task & outcome feed for live polling in the Execution tab.</summary>
    public async Task<IReadOnlyList<EvaluationTaskOutcomeDto>> RecentTasksAsync(CancellationToken cancellationToken)
    {
        DateTimeOffset now = clock.GetUtcNow();
        IReadOnlyList<ListingTask> tasks = await store.ListRecentTasksAsync(currentUser.OrganizationId, now.AddDays(-60), 60, cancellationToken);
        return tasks.Select(DescribeTaskOutcome).ToList();
    }

    /// <summary>Fast single-item recommendation lookup for `/inventory/[id]` without scanning the whole catalog.</summary>
    public async Task<AppResult<IReadOnlyList<InventoryRecommendationDto>>> ForItemAsync(Guid itemId, CancellationToken cancellationToken)
    {
        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        InventoryEvaluationPolicy policy = await store.FindPolicyAsync(organizationId, cancellationToken)
            ?? InventoryEvaluationPolicy.CreateDefault(organizationId);
        IReadOnlyList<InventoryRecommendation> recs = await store.ListPendingRecommendationsForItemAsync(organizationId, itemId, now, cancellationToken);
        if (recs.Count == 0)
        {
            return AppResult<IReadOnlyList<InventoryRecommendationDto>>.Ok([]);
        }

        MarketAnalysis? analysis = (await store.ListLatestAnalysesAsync(organizationId, [itemId], cancellationToken)).FirstOrDefault();
        return AppResult<IReadOnlyList<InventoryRecommendationDto>>.Ok(
            recs.OrderByDescending(r => PriorityRank(r.Priority))
                .ThenByDescending(r => r.ConfidenceScore)
                .Select(r => DescribeRecommendation(r, policy, analysis, now))
                .ToList());
    }

    /// <summary>
    /// Runs the deterministic vetted evaluator across active inventory and syncs fresh recommendations
    /// into the persistent PendingReview queue (respecting active snoozes/dismissals and cooldowns).
    /// </summary>
    public async Task<RefreshEvaluationResultDto> RefreshRecommendationsAsync(CancellationToken cancellationToken)
    {
        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        EvaluationContext ctx = await LoadContextAsync(organizationId, now, trackRecommendations: true, cancellationToken);

        foreach (InventoryRecommendation snoozed in ctx.Recommendations
                     .Where(r => r.Status == RecommendationStatus.Snoozed && r.SnoozedUntil <= now))
        {
            snoozed.Status = RecommendationStatus.PendingReview;
            snoozed.SnoozedUntil = null;
        }

        Dictionary<(Guid ItemId, Guid AccountId, ListingTaskAction Action), InventoryRecommendation> existingActive = [];
        HashSet<(Guid ItemId, Guid AccountId, ListingTaskAction Action)> suppressed = [];
        int externalPending = 0;
        foreach (InventoryRecommendation rec in ctx.Recommendations)
        {
            var key = (rec.InventoryItemId, rec.ChannelAccountId, rec.Action);
            if (rec.Status == RecommendationStatus.PendingReview && rec.Source == "Evaluator")
            {
                existingActive.TryAdd(key, rec);
            }
            else if (rec.Status == RecommendationStatus.PendingReview)
            {
                externalPending++;
            }
            else if (rec.Status == RecommendationStatus.Snoozed && rec.SnoozedUntil > now)
            {
                suppressed.Add(key);
            }
            else if (rec.Status == RecommendationStatus.Dismissed && rec.ReviewedAt >= now.AddDays(-30))
            {
                suppressed.Add(key);
            }
        }

        HashSet<(Guid ItemId, Guid AccountId, ListingTaskAction Action)> seenKeys = [];
        int created = 0, updated = 0, superseded = 0;
        List<InventoryRecommendation> autoApproveCandidates = [];

        foreach (InventoryItem item in ctx.Inventory)
        {
            InventoryEvaluationItemDto dto = EvaluateItem(item, ctx, now);
            foreach (EvaluationSuggestionDto suggestion in dto.Suggestions)
            {
                var key = (item.Id, suggestion.ChannelAccountId, suggestion.Action);
                if (suppressed.Contains(key))
                {
                    continue;
                }

                seenKeys.Add(key);
                ChannelListing? listing = item.ChannelListings.FirstOrDefault(l => l.ChannelAccountId == suggestion.ChannelAccountId);
                string currentTitle = listing?.CurrentTitle ?? item.Title;
                string? currentDesc = listing?.CurrentDescription ?? item.Description;

                if (existingActive.TryGetValue(key, out InventoryRecommendation? existing))
                {
                    existing.Priority = suggestion.Priority;
                    existing.Category = suggestion.Category;
                    existing.ConfidenceScore = suggestion.ConfidenceScore;
                    existing.VettingPassed = suggestion.VettingPassed;
                    existing.CurrentPrice = suggestion.CurrentPrice;
                    existing.SuggestedPrice = suggestion.SuggestedPrice;
                    existing.CurrentTitle = currentTitle;
                    existing.SuggestedTitle = suggestion.SuggestedTitle;
                    existing.CurrentDescription = currentDesc;
                    existing.SuggestedDescription = suggestion.SuggestedDescription;
                    existing.EstimatedNetProceeds = suggestion.EstimatedNetProceeds;
                    existing.EstimatedProfit = suggestion.EstimatedProfit;
                    existing.EstimatedMarginPercent = suggestion.EstimatedMarginPercent;
                    existing.RuleCode = suggestion.RuleCode;
                    existing.Rationale = Text.Fit(suggestion.Rationale, 600) ?? suggestion.Rationale;
                    existing.EvidenceJson = JsonSerializer.Serialize(suggestion.Evidence ?? [], JsonOptions);
                    existing.GuardrailWarningsJson = JsonSerializer.Serialize(suggestion.GuardrailWarnings ?? [], JsonOptions);
                    updated++;
                    if (EvaluationGuardrails.ShouldAutoApprove(ctx.Policy, existing))
                    {
                        autoApproveCandidates.Add(existing);
                    }
                }
                else
                {
                    InventoryRecommendation rec = new()
                    {
                        OrganizationId = organizationId,
                        InventoryItemId = item.Id,
                        ChannelAccountId = suggestion.ChannelAccountId,
                        Action = suggestion.Action,
                        Status = RecommendationStatus.PendingReview,
                        Category = suggestion.Category,
                        Priority = suggestion.Priority,
                        ConfidenceScore = suggestion.ConfidenceScore,
                        VettingPassed = suggestion.VettingPassed,
                        CurrentPrice = suggestion.CurrentPrice,
                        SuggestedPrice = suggestion.SuggestedPrice,
                        CurrentTitle = currentTitle,
                        SuggestedTitle = suggestion.SuggestedTitle,
                        CurrentDescription = currentDesc,
                        SuggestedDescription = suggestion.SuggestedDescription,
                        EstimatedNetProceeds = suggestion.EstimatedNetProceeds,
                        EstimatedProfit = suggestion.EstimatedProfit,
                        EstimatedMarginPercent = suggestion.EstimatedMarginPercent,
                        RuleCode = suggestion.RuleCode,
                        Source = "Evaluator",
                        Rationale = Text.Fit(suggestion.Rationale, 600) ?? suggestion.Rationale,
                        EvidenceJson = JsonSerializer.Serialize(suggestion.Evidence ?? [], JsonOptions),
                        GuardrailWarningsJson = JsonSerializer.Serialize(suggestion.GuardrailWarnings ?? [], JsonOptions),
                    };
                    store.AddRecommendation(rec);
                    created++;
                    if (EvaluationGuardrails.ShouldAutoApprove(ctx.Policy, rec))
                    {
                        autoApproveCandidates.Add(rec);
                    }
                }
            }
        }

        foreach (var (key, existing) in existingActive)
        {
            if (!seenKeys.Contains(key))
            {
                existing.Status = RecommendationStatus.Superseded;
                existing.ReviewedAt = now;
                superseded++;
            }
        }

        await store.SaveChangesAsync(cancellationToken);

        int autoApproved = 0;
        if (autoApproveCandidates.Count > 0)
        {
            AppResult<BulkApproveRecommendationsResultDto> bulk = await BulkApproveRecommendationsAsync(
                new BulkApproveRecommendationsRequest(
                    [.. autoApproveCandidates.Select(r => r.Id)],
                    VettedOnly: true),
                cancellationToken);
            if (bulk.Status == AppResultStatus.Ok)
            {
                autoApproved = bulk.Value!.Approved.Count;
            }
        }

        int totalPending = Math.Max(0, seenKeys.Count + externalPending - autoApproved);
        return new RefreshEvaluationResultDto(created, updated, superseded, autoApproved, totalPending);
    }

    public async Task<AppResult<InventoryEvaluationPolicyDto>> UpdatePolicyAsync(
        UpdateEvaluationPolicyRequest request,
        CancellationToken cancellationToken)
    {
        if (request.AgingDays < 7 || request.StaleDays <= request.AgingDays || request.AgedDays <= request.StaleDays)
        {
            return AppResult<InventoryEvaluationPolicyDto>.Validation("Age tiers must increase (e.g. 30 < 60 < 90 days) with Aging >= 7 days.");
        }

        if (request.AgingMarkdownPercent is < 0 or > 60
            || request.StaleMarkdownPercent is < 0 or > 70
            || request.AgedMarkdownPercent is < 0 or > 80)
        {
            return AppResult<InventoryEvaluationPolicyDto>.Validation("Markdown percentages must be between 0% and 80%.");
        }

        if (request.RepriceCooldownDays is < 1 or > 180)
        {
            return AppResult<InventoryEvaluationPolicyDto>.Validation("Repricing cooldown must be between 1 and 180 days.");
        }

        if (request.MinProfitMarginPercent is < 0 or > 90 || request.MinNetProfitDollars is < 0 or > 10_000)
        {
            return AppResult<InventoryEvaluationPolicyDto>.Validation("Profit floor settings must be non-negative.");
        }

        if (request.MaxSingleDropPercent is < 5 or > 80)
        {
            return AppResult<InventoryEvaluationPolicyDto>.Validation("Max single-step drop must be between 5% and 80%.");
        }

        Guid organizationId = currentUser.OrganizationId;
        InventoryEvaluationPolicy? policy = await store.FindPolicyAsync(organizationId, cancellationToken);
        if (policy is null)
        {
            policy = InventoryEvaluationPolicy.CreateDefault(organizationId);
            store.AddPolicy(policy);
        }

        policy.AgingDays = request.AgingDays;
        policy.StaleDays = request.StaleDays;
        policy.AgedDays = request.AgedDays;
        policy.AgingMarkdownPercent = request.AgingMarkdownPercent;
        policy.StaleMarkdownPercent = request.StaleMarkdownPercent;
        policy.AgedMarkdownPercent = request.AgedMarkdownPercent;
        policy.RepriceCooldownDays = request.RepriceCooldownDays;
        policy.MinProfitMarginPercent = request.MinProfitMarginPercent;
        policy.MinNetProfitDollars = request.MinNetProfitDollars;
        policy.MaxSingleDropPercent = request.MaxSingleDropPercent;
        policy.AutoApproveSafeMarkdowns = request.AutoApproveSafeMarkdowns;
        policy.AutoApproveDelistsOnSold = request.AutoApproveDelistsOnSold;

        await store.SaveChangesAsync(cancellationToken);
        return AppResult<InventoryEvaluationPolicyDto>.Ok(DescribePolicy(policy));
    }

    /// <summary>
    /// Validates and vets external-agent proposals (Claude, Gemini, ChatGPT, Grok) using targeted item-only queries.
    /// </summary>
    public async Task<AppResult<ApplyEvaluationProposalsResultDto>> ApplyProposalsAsync(
        ApplyEvaluationProposalsRequest request,
        CancellationToken cancellationToken)
    {
        AgentProposalInput[] proposals = [.. request.Proposals ?? []];
        if (proposals.Length is 0 or > ListingTaskService.MaxPerRequest)
        {
            return AppResult<ApplyEvaluationProposalsResultDto>.Validation($"Supply between 1 and {ListingTaskService.MaxPerRequest} proposals.");
        }

        Guid organizationId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        Guid[] itemIds = [.. proposals.Select(p => p.InventoryItemId).Distinct()];

        InventoryEvaluationPolicy policy = await store.FindPolicyAsync(organizationId, cancellationToken)
            ?? InventoryEvaluationPolicy.CreateDefault(organizationId);
        IReadOnlyList<ChannelAccount> accounts = await coverageStore.ListAccountsAsync(organizationId, cancellationToken);
        Dictionary<Guid, ChannelAccount> accountsById = accounts.ToDictionary(account => account.Id);
        Dictionary<Guid, InventoryItem> itemsById = (await store.FindInventoryItemsWithObservationsAsync(organizationId, itemIds, cancellationToken))
            .ToDictionary(item => item.Id);
        Dictionary<Guid, MarketAnalysis> analysesByItem = (await store.ListLatestAnalysesAsync(organizationId, itemIds, cancellationToken))
            .Where(a => a.InventoryItemId is not null)
            .ToDictionary(a => a.InventoryItemId!.Value);
        IReadOnlyList<ListingTask> recentItemTasks = await store.ListRecentTasksForItemsAsync(
            organizationId, itemIds, now.AddDays(-policy.RepriceCooldownDays), cancellationToken);

        List<EvaluationProposalPreviewDto> previews = [];
        List<ApproveListingTaskInput> readyToApprove = [];
        List<InventoryRecommendation> toStage = [];
        List<CoverageRefusalDto> preRefused = [];
        string source = Text.Fit(request.SourceAgent, 60) ?? "Agent";

        for (int index = 0; index < proposals.Length; index++)
        {
            AgentProposalInput proposal = proposals[index];
            itemsById.TryGetValue(proposal.InventoryItemId, out InventoryItem? item);
            ChannelAccount? account = ResolveAccount(proposal, accounts, accountsById);

            if (item is null || account is null)
            {
                string reason = item is null
                    ? "Inventory item was not found."
                    : $"Channel account for \"{proposal.Channel ?? proposal.ChannelAccountId?.ToString()}\" was not found or is inactive.";
                previews.Add(new EvaluationProposalPreviewDto(
                    index, proposal.InventoryItemId, item?.Title ?? "Unknown item", account?.Id, account?.DisplayName,
                    account?.Channel ?? proposal.Channel, proposal.Action, proposal.Price, proposal.Title, proposal.Description,
                    proposal.ExecutionMode ?? ListingExecutionMode.Assisted, proposal.Rationale, false, reason,
                    VettingPassed: false, ConfidenceScore: 0, GuardrailWarnings: [reason]));
                preRefused.Add(new CoverageRefusalDto(proposal.InventoryItemId, account?.Id ?? Guid.Empty, reason));
                continue;
            }

            ListingExecutionMode effectiveMode = proposal.ExecutionMode ?? account.ExecutionModeFor(proposal.Action);
            string? refusal = proposal.Price is <= 0m or > 1_000_000m
                ? "The price must be more than zero."
                : ListingTaskService.Refusal(proposal.Action, item, account);

            if (refusal is not null)
            {
                previews.Add(new EvaluationProposalPreviewDto(
                    index, item.Id, item.Title, account.Id, account.DisplayName, account.Channel, proposal.Action,
                    proposal.Price, proposal.Title, proposal.Description, effectiveMode, proposal.Rationale, false, refusal,
                    VettingPassed: false, ConfidenceScore: 0, GuardrailWarnings: [refusal]));
                preRefused.Add(new CoverageRefusalDto(item.Id, account.Id, refusal));
                continue;
            }

            ChannelListing? listing = item.ChannelListings.FirstOrDefault(l => l.ChannelAccountId == account.Id);
            decimal? currentPrice = listing?.ListedPrice ?? StorePublishing.ShelfPrice(item);
            bool inCooldown = IsInRepriceCooldown(item.Id, account.Id, listing, recentItemTasks, policy, now);
            VettingResult vetted = EvaluationGuardrails.VetCandidate(
                item, account, proposal.Action, currentPrice, proposal.Price, proposal.Title,
                policy, inCooldown, hasCategoryVelocity: false, proposal.Evidence ?? []);

            previews.Add(new EvaluationProposalPreviewDto(
                index, item.Id, item.Title, account.Id, account.DisplayName, account.Channel, proposal.Action,
                proposal.Price, proposal.Title, proposal.Description, effectiveMode, proposal.Rationale, true, null,
                VettingPassed: vetted.Passed,
                ConfidenceScore: vetted.Confidence,
                EstimatedProfit: vetted.EstimatedProfit,
                EstimatedMarginPercent: vetted.EstimatedMarginPercent,
                GuardrailWarnings: vetted.Warnings));

            if (request.StageForReview)
            {
                RecommendationCategory category = proposal.Action switch
                {
                    ListingTaskAction.Post => RecommendationCategory.CrossPost,
                    ListingTaskAction.Delist => RecommendationCategory.Delist,
                    _ => proposal.Title is not null || proposal.Description is not null
                        ? (proposal.Price is not null ? RecommendationCategory.Pricing : RecommendationCategory.CopyRefresh)
                        : RecommendationCategory.Pricing,
                };
                InventoryRecommendation rec = new()
                {
                    OrganizationId = organizationId,
                    InventoryItemId = item.Id,
                    InventoryItem = item,
                    ChannelAccountId = account.Id,
                    ChannelAccount = account,
                    Action = proposal.Action,
                    Status = RecommendationStatus.PendingReview,
                    Category = category,
                    Priority = vetted.Passed ? "High" : "Medium",
                    ConfidenceScore = vetted.Confidence,
                    VettingPassed = vetted.Passed,
                    CurrentPrice = proposal.Action == ListingTaskAction.Post ? StorePublishing.ShelfPrice(item) : currentPrice,
                    SuggestedPrice = proposal.Price,
                    CurrentTitle = listing?.CurrentTitle ?? item.Title,
                    SuggestedTitle = Text.Fit(proposal.Title, 300),
                    CurrentDescription = listing?.CurrentDescription ?? item.Description,
                    SuggestedDescription = Text.Fit(proposal.Description, 4000),
                    EstimatedNetProceeds = vetted.EstimatedNetProceeds,
                    EstimatedProfit = vetted.EstimatedProfit,
                    EstimatedMarginPercent = vetted.EstimatedMarginPercent,
                    RuleCode = "external_agent_proposal",
                    Source = source,
                    Rationale = Text.Fit(proposal.Rationale, 600) ?? $"Proposed by {source}.",
                    EvidenceJson = JsonSerializer.Serialize(vetted.Evidence, JsonOptions),
                    GuardrailWarningsJson = JsonSerializer.Serialize(vetted.Warnings, JsonOptions),
                };
                toStage.Add(rec);
            }
            else
            {
                readyToApprove.Add(new ApproveListingTaskInput(
                    item.Id,
                    account.Id,
                    proposal.Action,
                    proposal.Price,
                    proposal.AllowPossibleDuplicate,
                    proposal.Title,
                    proposal.Description,
                    effectiveMode,
                    proposal.Rationale,
                    source));
            }
        }

        if (request.DryRun)
        {
            return AppResult<ApplyEvaluationProposalsResultDto>.Ok(
                new ApplyEvaluationProposalsResultDto(true, [], preRefused, previews, []));
        }

        if (request.StageForReview)
        {
            foreach (InventoryRecommendation rec in toStage)
            {
                store.AddRecommendation(rec);
            }

            await store.SaveChangesAsync(cancellationToken);
            List<InventoryRecommendationDto> stagedDtos = toStage
                .Select(rec => DescribeRecommendation(rec, policy, analysesByItem.GetValueOrDefault(rec.InventoryItemId), now))
                .ToList();
            return AppResult<ApplyEvaluationProposalsResultDto>.Ok(
                new ApplyEvaluationProposalsResultDto(false, [], preRefused, previews, stagedDtos));
        }

        if (readyToApprove.Count == 0)
        {
            return AppResult<ApplyEvaluationProposalsResultDto>.Ok(
                new ApplyEvaluationProposalsResultDto(false, [], preRefused, previews, []));
        }

        AppResult<ApproveListingTasksResultDto> approved = await listingTasks.ApproveAsync(
            new ApproveListingTasksRequest(readyToApprove), cancellationToken);
        if (approved.Status != AppResultStatus.Ok)
        {
            return new AppResult<ApplyEvaluationProposalsResultDto>(approved.Status, default, approved.Message, approved.Code);
        }

        List<CoverageRefusalDto> allRefused = [.. preRefused, .. approved.Value!.Refused];
        return AppResult<ApplyEvaluationProposalsResultDto>.Ok(
            new ApplyEvaluationProposalsResultDto(false, approved.Value.Approved, allRefused, previews, []));
    }

    public async Task<AppResult<ListingTaskDto>> ApproveRecommendationAsync(
        Guid recommendationId,
        ApproveRecommendationRequest request,
        CancellationToken cancellationToken)
    {
        InventoryRecommendation? rec = await store.FindRecommendationAsync(currentUser.OrganizationId, recommendationId, cancellationToken);
        if (rec is null)
        {
            return AppResult<ListingTaskDto>.NotFound("That recommendation was not found.");
        }

        if (rec.Status is RecommendationStatus.Approved or RecommendationStatus.Superseded)
        {
            return AppResult<ListingTaskDto>.Conflict("That recommendation has already been handled.");
        }

        decimal? price = request.Price ?? rec.SuggestedPrice;
        string? title = request.Title ?? rec.SuggestedTitle;
        string? description = request.Description ?? rec.SuggestedDescription;

        AppResult<ApproveListingTasksResultDto> approved = await listingTasks.ApproveAsync(
            new ApproveListingTasksRequest(
            [
                new ApproveListingTaskInput(
                    rec.InventoryItemId,
                    rec.ChannelAccountId,
                    rec.Action,
                    price,
                    request.AllowPossibleDuplicate,
                    title,
                    description,
                    request.ExecutionMode,
                    rec.Rationale,
                    rec.Source),
            ]),
            cancellationToken);

        if (approved.Status != AppResultStatus.Ok)
        {
            return new AppResult<ListingTaskDto>(approved.Status, default, approved.Message, approved.Code);
        }

        if (approved.Value!.Approved.Count == 0)
        {
            string reason = approved.Value.Refused.FirstOrDefault()?.Reason ?? "That change could not be approved.";
            return AppResult<ListingTaskDto>.Validation(reason);
        }

        ListingTaskDto created = approved.Value.Approved[0];
        rec.Status = RecommendationStatus.Approved;
        rec.ReviewedAt = clock.GetUtcNow();
        rec.ReviewedByUserId = currentUser.UserId;
        rec.ListingTaskId = created.Id;
        rec.SuggestedPrice = price;
        rec.SuggestedTitle = title;
        rec.SuggestedDescription = description;
        await store.SaveChangesAsync(cancellationToken);

        return AppResult<ListingTaskDto>.Ok(created);
    }

    public async Task<AppResult<BulkApproveRecommendationsResultDto>> BulkApproveRecommendationsAsync(
        BulkApproveRecommendationsRequest request,
        CancellationToken cancellationToken)
    {
        Guid[] ids = [.. (request.RecommendationIds ?? []).Distinct()];
        if (ids.Length is 0 or > ListingTaskService.MaxPerRequest)
        {
            return AppResult<BulkApproveRecommendationsResultDto>.Validation($"Choose between 1 and {ListingTaskService.MaxPerRequest} recommendations.");
        }

        Guid orgId = currentUser.OrganizationId;
        DateTimeOffset now = clock.GetUtcNow();
        IReadOnlyList<InventoryRecommendation> found = await store.FindRecommendationsByIdsAsync(orgId, ids, cancellationToken);

        List<InventoryRecommendation> eligible = [];
        List<CoverageRefusalDto> refused = [];
        foreach (InventoryRecommendation rec in found)
        {
            if (rec.Status != RecommendationStatus.PendingReview)
            {
                refused.Add(new CoverageRefusalDto(rec.InventoryItemId, rec.ChannelAccountId, "Recommendation is no longer pending review."));
                continue;
            }

            if (request.VettedOnly && !rec.VettingPassed)
            {
                refused.Add(new CoverageRefusalDto(rec.InventoryItemId, rec.ChannelAccountId, "Skipped: has guardrail warnings that need individual review."));
                continue;
            }

            eligible.Add(rec);
        }

        if (eligible.Count == 0)
        {
            return AppResult<BulkApproveRecommendationsResultDto>.Ok(new BulkApproveRecommendationsResultDto([], refused));
        }

        AppResult<ApproveListingTasksResultDto> result = await listingTasks.ApproveAsync(
            new ApproveListingTasksRequest(
            [
                .. eligible.Select(rec => new ApproveListingTaskInput(
                    rec.InventoryItemId,
                    rec.ChannelAccountId,
                    rec.Action,
                    rec.SuggestedPrice,
                    false,
                    rec.SuggestedTitle,
                    rec.SuggestedDescription,
                    request.ExecutionModeOverride,
                    rec.Rationale,
                    rec.Source)),
            ]),
            cancellationToken);

        if (result.Status != AppResultStatus.Ok)
        {
            return new AppResult<BulkApproveRecommendationsResultDto>(result.Status, default, result.Message, result.Code);
        }

        Dictionary<(Guid ItemId, Guid AccountId), ListingTaskDto> createdMap = result.Value!.Approved
            .ToDictionary(task => (task.InventoryItemId, task.ChannelAccountId));
        foreach (InventoryRecommendation rec in eligible)
        {
            if (createdMap.TryGetValue((rec.InventoryItemId, rec.ChannelAccountId), out ListingTaskDto? task))
            {
                rec.Status = RecommendationStatus.Approved;
                rec.ReviewedAt = now;
                rec.ReviewedByUserId = currentUser.UserId;
                rec.ListingTaskId = task.Id;
            }
        }

        await store.SaveChangesAsync(cancellationToken);
        return AppResult<BulkApproveRecommendationsResultDto>.Ok(
            new BulkApproveRecommendationsResultDto(result.Value.Approved, [.. refused, .. result.Value.Refused]));
    }

    public async Task<AppResult<BatchTriageRecommendationsResultDto>> BatchTriageAsync(
        BatchTriageRecommendationsRequest request,
        CancellationToken cancellationToken)
    {
        Guid[] ids = [.. (request.RecommendationIds ?? []).Distinct()];
        if (ids.Length is 0 or > ListingTaskService.MaxPerRequest)
        {
            return AppResult<BatchTriageRecommendationsResultDto>.Validation($"Choose between 1 and {ListingTaskService.MaxPerRequest} recommendations.");
        }

        DateTimeOffset now = clock.GetUtcNow();
        IReadOnlyList<InventoryRecommendation> found = await store.FindRecommendationsByIdsAsync(currentUser.OrganizationId, ids, cancellationToken);
        int days = Math.Clamp(request.SnoozeDays, 1, 180);
        int updated = 0;

        foreach (InventoryRecommendation rec in found)
        {
            if (rec.Status is RecommendationStatus.Approved or RecommendationStatus.Superseded)
            {
                continue;
            }

            if (request.Action == BatchTriageAction.Snooze)
            {
                rec.Status = RecommendationStatus.Snoozed;
                rec.SnoozedUntil = now.AddDays(days);
            }
            else
            {
                rec.Status = RecommendationStatus.Dismissed;
                rec.DismissReason = Text.Fit(request.Reason, 300);
            }

            rec.ReviewedAt = now;
            rec.ReviewedByUserId = currentUser.UserId;
            updated++;
        }

        await store.SaveChangesAsync(cancellationToken);
        return AppResult<BatchTriageRecommendationsResultDto>.Ok(new BatchTriageRecommendationsResultDto(updated));
    }

    public async Task<AppResult> DismissRecommendationAsync(
        Guid recommendationId,
        DismissRecommendationRequest request,
        CancellationToken cancellationToken)
    {
        InventoryRecommendation? rec = await store.FindRecommendationAsync(currentUser.OrganizationId, recommendationId, cancellationToken);
        if (rec is null)
        {
            return AppResult.NotFound("That recommendation was not found.");
        }

        rec.Status = RecommendationStatus.Dismissed;
        rec.DismissReason = Text.Fit(request.Reason, 300);
        rec.ReviewedAt = clock.GetUtcNow();
        rec.ReviewedByUserId = currentUser.UserId;
        await store.SaveChangesAsync(cancellationToken);
        return AppResult.Ok();
    }

    public async Task<AppResult> SnoozeRecommendationAsync(
        Guid recommendationId,
        SnoozeRecommendationRequest request,
        CancellationToken cancellationToken)
    {
        InventoryRecommendation? rec = await store.FindRecommendationAsync(currentUser.OrganizationId, recommendationId, cancellationToken);
        if (rec is null)
        {
            return AppResult.NotFound("That recommendation was not found.");
        }

        int days = Math.Clamp(request.Days, 1, 180);
        DateTimeOffset now = clock.GetUtcNow();
        rec.Status = RecommendationStatus.Snoozed;
        rec.SnoozedUntil = now.AddDays(days);
        rec.ReviewedAt = now;
        rec.ReviewedByUserId = currentUser.UserId;
        await store.SaveChangesAsync(cancellationToken);
        return AppResult.Ok();
    }

    // ── Context Loading & Item Evaluation ──────────────────────────────────────────────────────

    private async Task<EvaluationContext> LoadContextAsync(
        Guid organizationId,
        DateTimeOffset now,
        bool trackRecommendations,
        CancellationToken cancellationToken)
    {
        InventoryEvaluationPolicy policy = await store.FindPolicyAsync(organizationId, cancellationToken)
            ?? InventoryEvaluationPolicy.CreateDefault(organizationId);
        IReadOnlyList<ChannelAccount> accounts = await store.ListActiveExternalAccountsAsync(organizationId, cancellationToken);
        IReadOnlyList<InventoryItem> inventory = await store.ListActiveInventoryAsync(organizationId, MaxAllowedItems, cancellationToken);
        Guid[] itemIds = [.. inventory.Select(item => item.Id)];
        string[] externalListingIds =
        [
            .. inventory
                .SelectMany(item => item.ChannelListings)
                .Where(l => !string.IsNullOrWhiteSpace(l.ExternalListingId))
                .Select(l => l.ExternalListingId!)
                .Distinct(),
        ];

        IReadOnlyList<MarketAnalysis> analyses = await store.ListLatestAnalysesAsync(organizationId, itemIds, cancellationToken);
        IReadOnlyList<ListingQualitySignal> qualitySignals = await store.ListLatestQualitySignalsAsync(organizationId, externalListingIds, cancellationToken);
        IReadOnlyList<ChannelCategoryVelocity> velocities = await store.ListCategoryVelocitiesAsync(organizationId, now.AddDays(-365), cancellationToken);
        IReadOnlyList<ListingTask> pending = await store.ListPendingTasksAsync(organizationId, cancellationToken);
        IReadOnlyList<ListingTask> recentTasks = await store.ListRecentTasksAsync(organizationId, now.AddDays(-60), 200, cancellationToken);
        IReadOnlyList<InventoryRecommendation> recs = await store.ListRecommendationsAsync(organizationId, trackRecommendations, cancellationToken);

        List<EvaluationAccountSummaryDto> accountSummaries = accounts
            .Select(account => new EvaluationAccountSummaryDto(
                account.Id,
                account.Channel,
                account.DisplayName,
                ListingPlatforms.Find(account.Channel) is not null,
                account.PostExecutionMode,
                account.UpdateExecutionMode,
                account.DelistExecutionMode,
                EvaluationGuardrails.EstimateFeePercent(account),
                EvaluationGuardrails.TitleLimitFor(account.Channel)))
            .ToList();

        return new EvaluationContext(
            policy,
            accounts,
            accountSummaries,
            inventory,
            analyses.Where(a => a.InventoryItemId is not null).ToDictionary(a => a.InventoryItemId!.Value),
            qualitySignals.ToDictionary(q => $"{q.Platform.ToLowerInvariant()}:{q.ExternalListingId}"),
            velocities,
            pending.ToLookup(task => task.InventoryItemId),
            recentTasks,
            recs);
    }

    private static InventoryEvaluationItemDto EvaluateItem(InventoryItem item, EvaluationContext ctx, DateTimeOffset now)
    {
        DateTimeOffset since = EvaluationGuardrails.EarliestListedAt(item);
        int daysListed = Math.Max(0, (int)Math.Floor((now - since).TotalDays));
        InventoryAgeBucket bucket = EvaluationGuardrails.BucketOf(daysListed, ctx.Policy);
        decimal shelfPrice = StorePublishing.ShelfPrice(item);
        (decimal? compMedian, int compCount) = EvaluationGuardrails.SoldCompStats(item, ctx.AnalysesByItem.GetValueOrDefault(item.Id));

        List<EvaluationListingDto> activeListings = [];
        List<Guid> missingAccounts = [];
        List<EvaluationSuggestionDto> suggestions = [];
        List<string> qualitySignals = [];
        HashSet<Guid> busyAccounts = [.. ctx.PendingTasksByItem[item.Id].Select(task => task.ChannelAccountId)];
        int photoCount = item.Photos.Count;

        if (photoCount < 3) qualitySignals.Add($"Only {photoCount} photo{(photoCount == 1 ? "" : "s")}");
        if (item.Title.Trim().Length < 35) qualitySignals.Add($"Short title ({item.Title.Trim().Length} chars)");
        if (string.IsNullOrWhiteSpace(item.Description) || item.Description.Trim().Length < 60) qualitySignals.Add("Thin or missing description");

        foreach (ChannelAccount account in ctx.Accounts)
        {
            ChannelCoverageState state = ChannelPresence.StateOn(account, [.. item.ChannelListings]);
            ChannelListing? listing = item.ChannelListings.FirstOrDefault(candidate => candidate.ChannelAccountId == account.Id);
            decimal feePct = EvaluationGuardrails.EstimateFeePercent(account);

            if (state is ChannelCoverageState.Live or ChannelCoverageState.PendingDelist && listing is not null)
            {
                decimal currentPrice = listing.ListedPrice ?? shelfPrice;
                int listingDays = listing.ListedAt is DateTimeOffset at
                    ? Math.Max(0, (int)Math.Floor((now - at).TotalDays))
                    : daysListed;
                decimal netProceeds = EvaluationGuardrails.NetProceeds(currentPrice, feePct);
                ListingQualitySignal? quality = listing.ExternalListingId is not null
                    ? ctx.QualityByKey.GetValueOrDefault($"{account.Channel.ToLowerInvariant()}:{listing.ExternalListingId}")
                    : null;

                if (quality is not null)
                {
                    if (quality.ClickThroughRate is < 0.8m && quality.DailyImpressions is >= 3m)
                        qualitySignals.Add($"{account.Channel}: low CTR ({quality.ClickThroughRate:0.0}% on {quality.DailyImpressions:0.#} impr/day)");
                    if (!string.IsNullOrWhiteSpace(quality.RecommendedItemSpecificsToAdd))
                        qualitySignals.Add($"{account.Channel}: missing specifics ({Text.Fit(quality.RecommendedItemSpecificsToAdd, 80)})");
                }

                activeListings.Add(new EvaluationListingDto(
                    account.Id, account.Channel, account.DisplayName, listing.Status, currentPrice, listingDays,
                    listing.ExternalListingId, listing.ExternalUrl, netProceeds,
                    listing.LastPriceChangedAt, listing.LastCopyChangedAt,
                    quality?.DailyImpressions, quality?.ClickThroughRate, quality?.SalesConversionRate, quality?.Action));

                if (busyAccounts.Contains(account.Id) || ListingPlatforms.Find(account.Channel) is null)
                {
                    continue;
                }

                if (state == ChannelCoverageState.PendingDelist)
                {
                    suggestions.Add(new EvaluationSuggestionDto(
                        account.Id, account.Channel, account.DisplayName, ListingTaskAction.Delist,
                        currentPrice, null, null, null,
                        "Item sold elsewhere or marked pending delist — take down immediately to prevent a double-sell.",
                        "High", "pending_delist", RecommendationCategory.Delist,
                        ConfidenceScore: 98, VettingPassed: true,
                        Evidence: ["Item status requires delist", $"Currently live on {account.DisplayName} at ${currentPrice:0.##}"],
                        GuardrailWarnings: []));
                    continue;
                }

                bool inPriceCooldown = IsInRepriceCooldown(item.Id, account.Id, listing, ctx.RecentTasks, ctx.Policy, now);
                bool hasVelocity = FindVelocity(ctx.Velocities, item.Category, account.Channel) is { SoldCount: >= 2 };

                if (!inPriceCooldown && compMedian is decimal median && compCount >= 2 && currentPrice > median * 1.20m)
                {
                    decimal aligned = EvaluationGuardrails.RoundForChannel(
                        account.Channel, Math.Max(median * 1.05m, EvaluationGuardrails.FloorPrice(item, feePct, ctx.Policy)));
                    if (aligned < currentPrice - 0.50m)
                    {
                        List<string> evidence =
                        [
                            $"{compCount} verified sold comps median ${median:0.##}",
                            $"Currently priced {Math.Round((currentPrice / median - 1m) * 100m)}% above comps (${currentPrice:0.##})",
                            $"Listed {listingDays}d on {account.DisplayName}",
                        ];
                        VettingResult vetted = EvaluationGuardrails.VetCandidate(
                            item, account, ListingTaskAction.Update, currentPrice, aligned, null,
                            ctx.Policy, inPriceCooldown, hasVelocity, evidence);
                        suggestions.Add(new EvaluationSuggestionDto(
                            account.Id, account.Channel, account.DisplayName, ListingTaskAction.Update,
                            currentPrice, aligned, null, null,
                            $"Priced above {compCount} sold comps (median ${median:0.##}) — align to ${aligned:0.##} to accelerate sell-through.",
                            "High", "comp_overpriced", RecommendationCategory.Pricing,
                            vetted.Confidence, vetted.Passed, vetted.EstimatedNetProceeds, vetted.EstimatedProfit, vetted.EstimatedMarginPercent,
                            vetted.Evidence, vetted.Warnings));
                        continue;
                    }
                }

                bool lowCtr = quality?.ClickThroughRate is < 0.8m && quality.DailyImpressions is >= 3m;
                bool weakCopy = (item.Title.Trim().Length < 35 || string.IsNullOrWhiteSpace(item.Description)) && listingDays >= 14;
                bool alreadyFairVsComps = compMedian is decimal fairMedian && compCount >= 2 && currentPrice <= fairMedian * 1.08m;
                bool copyReady = !listing.LastCopyChangedAt.HasValue || (now - listing.LastCopyChangedAt.Value).TotalDays >= 21;
                if ((lowCtr || (weakCopy && alreadyFairVsComps)) && copyReady)
                {
                    string improvedTitle = EvaluationGuardrails.BuildImprovedTitle(item, account.Channel);
                    string improvedDesc = EvaluationGuardrails.BuildImprovedDescription(item);
                    List<string> evidence = [];
                    if (lowCtr) evidence.Add($"Low CTR {quality!.ClickThroughRate:0.0}% across {quality.DailyImpressions:0.#} daily impressions");
                    if (alreadyFairVsComps) evidence.Add($"Price (${currentPrice:0.##}) is competitive vs {compCount} sold comps (median ${compMedian:0.##}) — fix copy instead of discounting");
                    if (item.Title.Trim().Length < 35) evidence.Add($"Current title is only {item.Title.Trim().Length} chars");
                    if (!string.IsNullOrWhiteSpace(quality?.RecommendedItemSpecificsToAdd)) evidence.Add($"Missing specifics: {Text.Fit(quality.RecommendedItemSpecificsToAdd, 80)}");

                    VettingResult vetted = EvaluationGuardrails.VetCandidate(
                        item, account, ListingTaskAction.Update, currentPrice, null, improvedTitle,
                        ctx.Policy, inPriceCooldown: false, hasVelocity, evidence);
                    suggestions.Add(new EvaluationSuggestionDto(
                        account.Id, account.Channel, account.DisplayName, ListingTaskAction.Update,
                        currentPrice, null, improvedTitle, improvedDesc,
                        lowCtr
                            ? $"Listing gets views ({quality!.DailyImpressions:0.#}/day) with low CTR ({quality.ClickThroughRate:0.0}%) — refresh title & description."
                            : "Price is fair vs sold comps — refresh title & description before cutting price.",
                        lowCtr ? "High" : "Medium", lowCtr ? "quality_low_ctr" : "copy_refresh",
                        lowCtr ? RecommendationCategory.QualityFix : RecommendationCategory.CopyRefresh,
                        vetted.Confidence, vetted.Passed, vetted.EstimatedNetProceeds, vetted.EstimatedProfit, vetted.EstimatedMarginPercent,
                        vetted.Evidence, vetted.Warnings));
                    continue;
                }

                if (!inPriceCooldown && listingDays >= ctx.Policy.AgingDays && currentPrice > 0m)
                {
                    decimal dropPct = listingDays >= ctx.Policy.AgedDays
                        ? ctx.Policy.AgedMarkdownPercent
                        : listingDays >= ctx.Policy.StaleDays
                            ? ctx.Policy.StaleMarkdownPercent
                            : ctx.Policy.AgingMarkdownPercent;

                    decimal rawTarget = EvaluationGuardrails.RoundForChannel(account.Channel, Math.Max(1m, currentPrice * (1m - dropPct / 100m)));
                    decimal floor = EvaluationGuardrails.FloorPrice(item, feePct, ctx.Policy);
                    decimal targetPrice = Math.Max(rawTarget, Math.Min(currentPrice, floor));

                    if (targetPrice < currentPrice - 0.50m)
                    {
                        List<string> evidence =
                        [
                            $"Listed {listingDays}d on {account.DisplayName} ({bucket} tier ≥{ctx.Policy.AgingDays}d)",
                            $"Est. fee ~{feePct:0.#}%",
                        ];
                        if (compMedian is decimal m && compCount > 0) evidence.Add($"Sold comps ({compCount}) median ${m:0.##}");
                        if (item.PurchasePrice is decimal c and > 0m) evidence.Add($"Purchase cost ${c:0.##} (floor ${floor:0.##})");

                        VettingResult vetted = EvaluationGuardrails.VetCandidate(
                            item, account, ListingTaskAction.Update, currentPrice, targetPrice, null,
                            ctx.Policy, inPriceCooldown, hasVelocity, evidence);
                        string priority = listingDays >= ctx.Policy.AgedDays ? "High" : listingDays >= ctx.Policy.StaleDays ? "Medium" : "Low";
                        string rule = listingDays >= ctx.Policy.AgedDays ? "aged_markdown" : listingDays >= ctx.Policy.StaleDays ? "stale_markdown" : "aging_markdown";
                        suggestions.Add(new EvaluationSuggestionDto(
                            account.Id, account.Channel, account.DisplayName, ListingTaskAction.Update,
                            currentPrice, targetPrice, null, null,
                            $"Listed {listingDays}d ({bucket}) — {dropPct:0.#}% markdown from ${currentPrice:0.##} to ${targetPrice:0.##} while protecting margin floor.",
                            priority, rule, RecommendationCategory.Pricing,
                            vetted.Confidence, vetted.Passed, vetted.EstimatedNetProceeds, vetted.EstimatedProfit, vetted.EstimatedMarginPercent,
                            vetted.Evidence, vetted.Warnings));
                    }
                    else if (listingDays >= ctx.Policy.AgedDays)
                    {
                        suggestions.Add(new EvaluationSuggestionDto(
                            account.Id, account.Channel, account.DisplayName, ListingTaskAction.Delist,
                            currentPrice, null, null, null,
                            $"Aged {listingDays}d at cost floor (${currentPrice:0.##}) — delist to relist fresh, bundle, or liquidate locally.",
                            "Medium", "aged_at_floor_delist", RecommendationCategory.Delist,
                            ConfidenceScore: 76, VettingPassed: true, EstimatedNetProceeds: netProceeds,
                            Evidence: [$"Listed {listingDays}d (aged ≥{ctx.Policy.AgedDays}d)", $"Already at margin/cost floor (${currentPrice:0.##})"],
                            GuardrailWarnings: []));
                    }
                }
            }
            else if (ChannelPresence.IsGap(state))
            {
                missingAccounts.Add(account.Id);
                if (!busyAccounts.Contains(account.Id)
                    && ListingPlatforms.Find(account.Channel) is not null
                    && StorePublishing.ReasonsItCannotBeListed(item).Count == 0
                    && shelfPrice > 0m)
                {
                    decimal suggestedPrice = EvaluationGuardrails.RoundForChannel(account.Channel, EvaluationGuardrails.SuggestedChannelPrice(shelfPrice, feePct));
                    ChannelCategoryVelocity? velocity = FindVelocity(ctx.Velocities, item.Category, account.Channel);
                    List<string> evidence =
                    [
                        $"Not listed on {account.DisplayName} (~{feePct:0.#}% est. fee)",
                        $"Currently {daysListed}d in inventory at ${shelfPrice:0.##} shelf price",
                    ];
                    if (velocity is not null && velocity.SoldCount >= 2)
                    {
                        evidence.Add($"Your {velocity.Category} sells in ~{velocity.AverageDaysToSell:0.#}d on {account.Channel} ({velocity.SoldCount} sales, avg ${velocity.AverageNetProfit:0.##} net)");
                    }

                    VettingResult vetted = EvaluationGuardrails.VetCandidate(
                        item, account, ListingTaskAction.Post, shelfPrice, suggestedPrice, null,
                        ctx.Policy, inPriceCooldown: false, velocity is { SoldCount: >= 2 }, evidence);
                    string priority = (velocity is { SoldCount: >= 2, AverageDaysToSell: <= 21 } || daysListed >= ctx.Policy.AgingDays) ? "High" : "Medium";
                    suggestions.Add(new EvaluationSuggestionDto(
                        account.Id, account.Channel, account.DisplayName, ListingTaskAction.Post,
                        null, suggestedPrice, null, null,
                        velocity is not null && velocity.SoldCount >= 2
                            ? $"Strong channel fit: your {velocity.Category} moves in ~{velocity.AverageDaysToSell:0.#}d on {account.Channel}."
                            : $"Coverage gap on {account.DisplayName} (~{feePct:0.#}% fee) — expand reach at ${suggestedPrice:0.##}.",
                        priority, "coverage_gap", RecommendationCategory.CrossPost,
                        vetted.Confidence, vetted.Passed, vetted.EstimatedNetProceeds, vetted.EstimatedProfit, vetted.EstimatedMarginPercent,
                        vetted.Evidence, vetted.Warnings));
                }
            }
        }

        InventoryPhoto? hero = item.Photos.OrderByDescending(photo => photo.IsHero).ThenBy(photo => photo.SortOrder).FirstOrDefault();
        return new InventoryEvaluationItemDto(
            item.Id, item.Title, item.Description, item.Brand, item.Category, item.Condition, item.SizeValue, item.Colors,
            hero is null ? null : InventoryPhotoSet.ThumbnailUrl(item.Id, hero.Id),
            item.Status, shelfPrice, item.PurchasePrice, item.EstimatedSalePrice, daysListed, bucket,
            activeListings, missingAccounts, suggestions, ctx.PendingTasksByItem[item.Id].Count(),
            compMedian, compCount, photoCount, qualitySignals);
    }

    private static bool IsInRepriceCooldown(
        Guid itemId,
        Guid accountId,
        ChannelListing? listing,
        IReadOnlyList<ListingTask> recentTasks,
        InventoryEvaluationPolicy policy,
        DateTimeOffset now)
    {
        DateTimeOffset cutoff = now.AddDays(-policy.RepriceCooldownDays);
        if (listing?.LastPriceChangedAt is DateTimeOffset changed && changed >= cutoff)
        {
            return true;
        }

        return recentTasks.Any(t =>
            t.InventoryItemId == itemId
            && t.ChannelAccountId == accountId
            && t.Action == ListingTaskAction.Update
            && t.Price is not null
            && t.Status == ListingTaskStatus.Done
            && (t.FinishedAt ?? t.ApprovedAt) >= cutoff);
    }

    private static ChannelCategoryVelocity? FindVelocity(IReadOnlyList<ChannelCategoryVelocity> velocities, string? category, string platform)
    {
        if (string.IsNullOrWhiteSpace(category)) return null;
        return velocities.FirstOrDefault(v =>
            string.Equals(v.Category, category.Trim(), StringComparison.OrdinalIgnoreCase)
            && string.Equals(v.Platform, platform, StringComparison.OrdinalIgnoreCase));
    }

    private static InventoryRecommendationDto DescribeRecommendation(
        InventoryRecommendation rec,
        InventoryEvaluationPolicy policy,
        MarketAnalysis? analysis,
        DateTimeOffset now)
    {
        InventoryItem? item = rec.InventoryItem;
        ChannelAccount? account = rec.ChannelAccount;
        DateTimeOffset since = item is not null ? EvaluationGuardrails.EarliestListedAt(item) : now;
        int daysListed = Math.Max(0, (int)Math.Floor((now - since).TotalDays));
        InventoryPhoto? hero = item?.Photos.OrderByDescending(p => p.IsHero).ThenBy(p => p.SortOrder).FirstOrDefault();
        (decimal? compMedian, int compCount) = item is not null
            ? EvaluationGuardrails.SoldCompStats(item, analysis)
            : (null, 0);

        return new InventoryRecommendationDto(
            rec.Id, rec.InventoryItemId, item?.Title ?? "Untitled item",
            hero is null || item is null ? null : InventoryPhotoSet.ThumbnailUrl(item.Id, hero.Id),
            daysListed, EvaluationGuardrails.BucketOf(daysListed, policy),
            item?.PurchasePrice, compMedian, compCount,
            rec.ChannelAccountId, account?.Channel ?? "Marketplace", account?.DisplayName ?? "Account",
            EvaluationGuardrails.TitleLimitFor(account?.Channel),
            account?.ExecutionModeFor(rec.Action) ?? ListingExecutionMode.Assisted,
            rec.Action, rec.Status, rec.Category, rec.Priority, rec.ConfidenceScore, rec.VettingPassed,
            rec.CurrentPrice, rec.SuggestedPrice, rec.CurrentTitle, rec.SuggestedTitle,
            rec.CurrentDescription, rec.SuggestedDescription,
            rec.EstimatedNetProceeds, rec.EstimatedProfit, rec.EstimatedMarginPercent,
            rec.RuleCode, rec.Source, rec.Rationale,
            DeserializeStrings(rec.EvidenceJson), DeserializeStrings(rec.GuardrailWarningsJson),
            rec.CreatedAt, rec.SnoozedUntil, rec.ListingTaskId);
    }

    private static EvaluationTaskOutcomeDto DescribeTaskOutcome(ListingTask task)
    {
        DateTimeOffset? soldAt = task.InventoryItem?.SoldAt;
        bool soldSince = task.Status == ListingTaskStatus.Done
            && soldAt is not null
            && soldAt >= (task.FinishedAt ?? task.ApprovedAt);

        return new EvaluationTaskOutcomeDto(
            task.Id, task.InventoryItemId, task.InventoryItem?.Title ?? "Untitled item",
            task.ChannelAccount?.Channel ?? "Marketplace", task.ChannelAccount?.DisplayName ?? "Account",
            task.Action, task.Status, task.ExecutionMode, task.Price,
            !string.IsNullOrWhiteSpace(task.Title), !string.IsNullOrWhiteSpace(task.Description),
            task.Rationale, task.Source, task.ApprovedAt, task.FinishedAt, task.Message, soldSince, soldAt);
    }

    private static InventoryEvaluationPolicyDto DescribePolicy(InventoryEvaluationPolicy p) => new(
        p.AgingDays, p.StaleDays, p.AgedDays,
        p.AgingMarkdownPercent, p.StaleMarkdownPercent, p.AgedMarkdownPercent,
        p.RepriceCooldownDays, p.MinProfitMarginPercent, p.MinNetProfitDollars, p.MaxSingleDropPercent,
        p.AutoApproveSafeMarkdowns, p.AutoApproveDelistsOnSold);

    private static IReadOnlyList<string> DeserializeStrings(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return JsonSerializer.Deserialize<List<string>>(json, JsonOptions) ?? [];
        }
        catch
        {
            return [];
        }
    }

    private static int PriorityRank(string priority) => priority switch
    {
        "High" => 3,
        "Medium" => 2,
        _ => 1,
    };

    private static ChannelAccount? ResolveAccount(
        AgentProposalInput proposal,
        IReadOnlyList<ChannelAccount> accounts,
        Dictionary<Guid, ChannelAccount> accountsById)
    {
        if (proposal.ChannelAccountId is Guid accountId && accountsById.TryGetValue(accountId, out ChannelAccount? exact))
        {
            return exact;
        }

        if (!string.IsNullOrWhiteSpace(proposal.Channel))
        {
            string wanted = proposal.Channel.Trim();
            return accounts.FirstOrDefault(account =>
                string.Equals(account.Channel, wanted, StringComparison.OrdinalIgnoreCase)
                || string.Equals(account.DisplayName, wanted, StringComparison.OrdinalIgnoreCase));
        }

        return null;
    }

    private sealed record EvaluationContext(
        InventoryEvaluationPolicy Policy,
        IReadOnlyList<ChannelAccount> Accounts,
        IReadOnlyList<EvaluationAccountSummaryDto> AccountSummaries,
        IReadOnlyList<InventoryItem> Inventory,
        Dictionary<Guid, MarketAnalysis> AnalysesByItem,
        Dictionary<string, ListingQualitySignal> QualityByKey,
        IReadOnlyList<ChannelCategoryVelocity> Velocities,
        ILookup<Guid, ListingTask> PendingTasksByItem,
        IReadOnlyList<ListingTask> RecentTasks,
        IReadOnlyList<InventoryRecommendation> Recommendations);
}
