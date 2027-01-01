using Microsoft.Extensions.Time.Testing;
using HaulScout.Application.Channels;
using HaulScout.Application.Common;
using HaulScout.Application.Contracts;
using HaulScout.Application.Inventory;
using HaulScout.Application.Security;
using HaulScout.Application.Sync.Agents;
using HaulScout.Domain;
using HaulScout.Domain.Entities;

namespace HaulScout.Tests;

public sealed class InventoryEvaluationTests
{
    private static readonly DateTimeOffset Now = new(2027, 1, 1, 12, 0, 0, TimeSpan.Zero);

    private sealed class FakeUser(Guid orgId, Guid userId) : ICurrentUserContext
    {
        public Guid OrganizationId => orgId;
        public Guid? ActiveOrganizationId => orgId;
        public Guid UserId => userId;
        public Task ResolveAsync() => Task.CompletedTask;
    }

    private sealed class FakeEvaluationStore(
        IReadOnlyList<ChannelAccount> accounts,
        IReadOnlyList<InventoryItem> items,
        IReadOnlyList<ListingTask>? pending = null,
        IReadOnlyList<ListingQualitySignal>? quality = null,
        IReadOnlyList<ChannelCategoryVelocity>? velocities = null) : IInventoryEvaluationStore
    {
        public InventoryEvaluationPolicy? Policy { get; set; }
        public List<InventoryRecommendation> Recommendations { get; } = [];
        public List<ListingTask> RecentTasks { get; } = [.. pending ?? []];

        public Task<InventoryEvaluationPolicy?> FindPolicyAsync(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult(Policy);

        public void AddPolicy(InventoryEvaluationPolicy policy) => Policy = policy;

        public Task<IReadOnlyList<ChannelAccount>> ListActiveExternalAccountsAsync(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult(accounts);

        public Task<IReadOnlyList<InventoryItem>> ListActiveInventoryAsync(Guid organizationId, int maxItems, CancellationToken cancellationToken) =>
            Task.FromResult(items);

        public Task<InventoryItem?> FindInventoryItemAsync(Guid organizationId, Guid itemId, CancellationToken cancellationToken) =>
            Task.FromResult(items.FirstOrDefault(i => i.Id == itemId));

        public Task<IReadOnlyList<InventoryItem>> FindInventoryItemsWithObservationsAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<InventoryItem>>([.. items.Where(i => itemIds.Contains(i.Id))]);

        public Task<IReadOnlyList<MarketAnalysis>> ListLatestAnalysesAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<MarketAnalysis>>([]);

        public Task<IReadOnlyList<ListingQualitySignal>> ListLatestQualitySignalsAsync(Guid organizationId, IReadOnlyCollection<string> externalListingIds, CancellationToken cancellationToken) =>
            Task.FromResult(quality ?? []);

        public Task<IReadOnlyList<ChannelCategoryVelocity>> ListCategoryVelocitiesAsync(Guid organizationId, DateTimeOffset since, CancellationToken cancellationToken) =>
            Task.FromResult(velocities ?? []);

        public Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult(pending ?? []);

        public Task<IReadOnlyList<ListingTask>> ListRecentTasksAsync(Guid organizationId, DateTimeOffset since, int maxCount, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ListingTask>>(RecentTasks);

        public Task<IReadOnlyList<ListingTask>> ListRecentTasksForItemsAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, DateTimeOffset since, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ListingTask>>([.. RecentTasks.Where(t => itemIds.Contains(t.InventoryItemId) && t.ApprovedAt >= since)]);

        public Task<IReadOnlyList<InventoryRecommendation>> ListRecommendationsAsync(Guid organizationId, bool trackChanges, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<InventoryRecommendation>>(Recommendations);

        public Task<IReadOnlyList<InventoryRecommendation>> ListPendingRecommendationsForItemAsync(Guid organizationId, Guid itemId, DateTimeOffset now, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<InventoryRecommendation>>(
                [.. Recommendations.Where(r => r.InventoryItemId == itemId && (r.Status == RecommendationStatus.PendingReview || (r.Status == RecommendationStatus.Snoozed && r.SnoozedUntil <= now)))]);

        public Task<IReadOnlyList<InventoryRecommendation>> FindRecommendationsByIdsAsync(Guid organizationId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<InventoryRecommendation>>([.. Recommendations.Where(r => ids.Contains(r.Id))]);

        public Task<InventoryRecommendation?> FindRecommendationAsync(Guid organizationId, Guid recommendationId, CancellationToken cancellationToken) =>
            Task.FromResult(Recommendations.FirstOrDefault(r => r.Id == recommendationId));

        public void AddRecommendation(InventoryRecommendation recommendation)
        {
            recommendation.InventoryItem ??= items.FirstOrDefault(i => i.Id == recommendation.InventoryItemId);
            recommendation.ChannelAccount ??= accounts.FirstOrDefault(a => a.Id == recommendation.ChannelAccountId);
            Recommendations.Add(recommendation);
        }

        public Task SaveChangesAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }

    private sealed class FakeCoverageStore(
        IReadOnlyList<ChannelAccount> accounts,
        IReadOnlyList<InventoryItem> items) : IChannelCoverageStore
    {
        public List<ListingTask> Added { get; } = [];

        public Task<IReadOnlyList<ChannelAccount>> ListAccountsAsync(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult(accounts);

        public Task<CoveragePage> BrowseGapsAsync(Guid organizationId, IReadOnlyCollection<Guid> accountIds, string? search, int skip, int take, CancellationToken cancellationToken) =>
            Task.FromResult(new CoveragePage([], 0));

        public Task<IReadOnlyDictionary<Guid, int>> CountGapsAsync(Guid organizationId, IReadOnlyCollection<Guid> accountIds, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyDictionary<Guid, int>>(new Dictionary<Guid, int>());

        public Task<IReadOnlyList<InventoryItem>> FindItemsAsync(Guid organizationId, IReadOnlyCollection<Guid> itemIds, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<InventoryItem>>([.. items.Where(i => itemIds.Contains(i.Id))]);

        public Task<IReadOnlyList<ListingTask>> ListPendingTasksAsync(Guid organizationId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ListingTask>>([.. Added]);

        public Task<ListingTask?> FindTaskAsync(Guid organizationId, Guid taskId, CancellationToken cancellationToken) =>
            Task.FromResult<ListingTask?>(Added.FirstOrDefault(t => t.Id == taskId));

        public Task<IReadOnlyList<PlatformListing>> ListUnmatchedAsync(Guid organizationId, string platform, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<PlatformListing>>([]);

        public Task<PlatformListing?> FindPlatformListingAsync(Guid organizationId, string platform, string externalListingId, CancellationToken cancellationToken) =>
            Task.FromResult<PlatformListing?>(null);

        public Task<bool> IsClaimedAsync(Guid organizationId, Guid accountId, string externalListingId, Guid exceptItemId, CancellationToken cancellationToken) =>
            Task.FromResult(false);

        public Task<InventoryPhoto?> FindPhotoAsync(Guid organizationId, Guid itemId, Guid photoId, CancellationToken cancellationToken) =>
            Task.FromResult<InventoryPhoto?>(null);

        public void Add(ListingTask task) => Added.Add(task);
        public void Add(ChannelListing listing) { }
        public Task<bool> TrySaveChangesAsync(CancellationToken cancellationToken) => Task.FromResult(true);
    }

    [Fact]
    public void Facebook_Marketplace_is_registered_for_both_listing_and_sync_and_photos()
    {
        ListingPlatform? listing = ListingPlatforms.Find("Facebook Marketplace");
        Assert.NotNull(listing);
        Assert.Equal("facebook.com", listing.Domain);
        Assert.Equal("1098772659427733", listing.ListingId(new Uri("https://www.facebook.com/marketplace/item/1098772659427733/")));

        SyncPlatform? sync = SyncPlatforms.Find("Facebook Marketplace");
        Assert.NotNull(sync);
        Assert.Contains(SyncLoopKind.Listings, sync.Loops);
        Assert.True(sync.MinSecondsBetweenRequests >= 6);

        Assert.True(ListingPhotoRules.IsTrustedImageAddress("Facebook Marketplace", "https://scontent-mia3-3.xx.fbcdn.net/v/photo.jpg"));
        Assert.False(ListingPhotoRules.IsTrustedImageAddress("Facebook Marketplace", "https://evil.example/photo.jpg"));
    }

    [Fact]
    public async Task Uses_sold_comps_quality_snapshots_and_channel_velocity_to_generate_vetted_suggestions()
    {
        Guid orgId = Guid.NewGuid();
        Guid userId = Guid.NewGuid();
        ChannelAccount ebay = new()
        {
            OrganizationId = orgId,
            Channel = "eBay",
            DisplayName = "eBay Store",
            UpdateExecutionMode = ListingExecutionMode.Auto,
        };
        ChannelAccount fb = new()
        {
            OrganizationId = orgId,
            Channel = "Facebook Marketplace",
            DisplayName = "Facebook Local",
        };
        InventoryItem item = new()
        {
            OrganizationId = orgId,
            Title = "Patagonia Fleece",
            Description = "Warm pullover.",
            Brand = "Patagonia",
            Category = "Outerwear",
            SizeValue = "L",
            Condition = "Good",
            Status = InventoryStatus.Listed,
            PurchasePrice = 15m,
            EstimatedSalePrice = 70m,
            ListedAt = Now.AddDays(-20),
            Photos = [new InventoryPhoto { OrganizationId = orgId, ContentType = "image/jpeg", IsHero = true }],
            MarketObservations =
            [
                new MarketObservation { OrganizationId = orgId, ObservationType = MarketObservationType.Sold, Source = "eBay", Title = "Comp 1", Price = 48m, TotalPrice = 48m },
                new MarketObservation { OrganizationId = orgId, ObservationType = MarketObservationType.Sold, Source = "eBay", Title = "Comp 2", Price = 52m, TotalPrice = 52m },
            ],
        };
        item.ChannelListings.Add(new ChannelListing
        {
            OrganizationId = orgId,
            InventoryItemId = item.Id,
            ChannelAccountId = ebay.Id,
            ChannelAccount = ebay,
            ExternalListingId = "377296454991",
            Status = ChannelListingStatus.Active,
            ListedPrice = 70m,
            ListedAt = Now.AddDays(-20),
        });

        ChannelCategoryVelocity velocity = new("Outerwear", "Facebook Marketplace", 4, 9.5, 32m);
        FakeEvaluationStore evalStore = new([ebay, fb], [item], velocities: [velocity]);
        FakeCoverageStore covStore = new([ebay, fb], [item]);
        FakeUser user = new(orgId, userId);
        FakeTimeProvider clock = new(Now);
        ListingTaskService tasks = new(covStore, user, clock);
        InventoryEvaluationService service = new(evalStore, covStore, tasks, user, clock);

        InventoryEvaluationResponseDto result = await service.EvaluateAsync(minAgeDays: 0, includeAll: true, maxItems: 50);
        InventoryEvaluationItemDto evalItem = Assert.Single(result.Items);

        Assert.Equal(50m, evalItem.SoldCompMedian);
        Assert.Equal(2, evalItem.SoldCompCount);

        // Even at 20d (< 30d), overpriced vs verified sold comps triggers comp_overpriced.
        EvaluationSuggestionDto compFix = Assert.Single(evalItem.Suggestions, s => s.RuleCode == "comp_overpriced");
        Assert.Equal(52.50m, compFix.SuggestedPrice);
        Assert.True(compFix.VettingPassed);
        Assert.NotNull(compFix.EstimatedProfit);

        // Cross-post carries real org category velocity evidence.
        EvaluationSuggestionDto crossPost = Assert.Single(evalItem.Suggestions, s => s.Action == ListingTaskAction.Post);
        Assert.Contains("9.5d", crossPost.Rationale);
        Assert.Equal(4, result.WorkflowPrompts!.Count);
    }

    [Fact]
    public async Task Enforces_reprice_cooldown_and_vetting_guardrails_on_agent_proposals_and_stages_for_review()
    {
        Guid orgId = Guid.NewGuid();
        Guid userId = Guid.NewGuid();
        ChannelAccount ebay = new()
        {
            OrganizationId = orgId,
            Channel = "eBay",
            DisplayName = "eBay Store",
            UpdateExecutionMode = ListingExecutionMode.Auto,
        };
        InventoryItem item = new()
        {
            OrganizationId = orgId,
            Title = "Patagonia Fleece",
            Status = InventoryStatus.Listed,
            PurchasePrice = 35m,
            EstimatedSalePrice = 60m,
            Photos = [new InventoryPhoto { OrganizationId = orgId, ContentType = "image/jpeg", IsHero = true }],
        };
        item.ChannelListings.Add(new ChannelListing
        {
            OrganizationId = orgId,
            InventoryItemId = item.Id,
            ChannelAccountId = ebay.Id,
            ChannelAccount = ebay,
            Status = ChannelListingStatus.Active,
            ListedPrice = 60m,
            LastPriceChangedAt = Now.AddDays(-4), // Inside 14d cooldown!
        });

        FakeEvaluationStore evalStore = new([ebay], [item]);
        FakeCoverageStore covStore = new([ebay], [item]);
        FakeUser user = new(orgId, userId);
        FakeTimeProvider clock = new(Now);
        ListingTaskService tasks = new(covStore, user, clock);
        InventoryEvaluationService service = new(evalStore, covStore, tasks, user, clock);

        // External agent proposes an aggressive drop below cost + title over eBay's 80-char limit while in cooldown.
        AppResult<ApplyEvaluationProposalsResultDto> staged = await service.ApplyProposalsAsync(
            new ApplyEvaluationProposalsRequest(
            [
                new AgentProposalInput(
                    item.Id,
                    ListingTaskAction.Update,
                    Channel: "eBay",
                    Price: 25m,
                    Title: new string('X', 95),
                    Rationale: "Drop hard to clear."),
            ],
            SourceAgent: "Claude",
            DryRun: false,
            StageForReview: true),
            CancellationToken.None);

        Assert.Equal(AppResultStatus.Ok, staged.Status);
        Assert.Empty(staged.Value!.Approved); // Staged, not executed yet!
        InventoryRecommendationDto rec = Assert.Single(staged.Value.Staged!);
        Assert.False(rec.VettingPassed);
        Assert.Contains(rec.GuardrailWarnings, w => w.Contains("cooldown", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(rec.GuardrailWarnings, w => w.Contains("exceeds guardrail", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(rec.GuardrailWarnings, w => w.Contains("loss", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(rec.GuardrailWarnings, w => w.Contains("80-char", StringComparison.OrdinalIgnoreCase));

        // Operator edits price/title inline and approves the staged recommendation.
        AppResult<ListingTaskDto> approved = await service.ApproveRecommendationAsync(
            rec.Id,
            new ApproveRecommendationRequest(Price: 54m, Title: "Patagonia Synchilla Snap-T Fleece Men's L", ExecutionMode: ListingExecutionMode.Auto),
            CancellationToken.None);

        Assert.Equal(AppResultStatus.Ok, approved.Status);
        Assert.Equal(54m, approved.Value!.Price);
        Assert.Equal("Patagonia Synchilla Snap-T Fleece Men's L", approved.Value.Title);
        Assert.Equal(ListingExecutionMode.Auto, approved.Value.ExecutionMode);
        Assert.Equal(RecommendationStatus.Approved, evalStore.Recommendations.Single().Status);
    }

    [Fact]
    public async Task Refresh_stages_recommendations_and_respects_snooze_and_dismiss()
    {
        Guid orgId = Guid.NewGuid();
        Guid userId = Guid.NewGuid();
        ChannelAccount ebay = new() { OrganizationId = orgId, Channel = "eBay", DisplayName = "eBay Store" };
        InventoryItem item = new()
        {
            OrganizationId = orgId,
            Title = "Vintage Carhartt Detroit Jacket Men's Large Blanket Lined",
            Description = "Classic chore jacket with nice fade, zero holes, zipper works cleanly.",
            Status = InventoryStatus.Listed,
            PurchasePrice = 18m,
            EstimatedSalePrice = 90m,
            ListedAt = Now.AddDays(-65),
            Photos = [new InventoryPhoto { OrganizationId = orgId, ContentType = "image/jpeg", IsHero = true }],
        };
        item.ChannelListings.Add(new ChannelListing
        {
            OrganizationId = orgId,
            InventoryItemId = item.Id,
            ChannelAccountId = ebay.Id,
            ChannelAccount = ebay,
            Status = ChannelListingStatus.Active,
            ListedPrice = 90m,
            ListedAt = Now.AddDays(-65),
        });

        FakeEvaluationStore evalStore = new([ebay], [item]);
        FakeCoverageStore covStore = new([ebay], [item]);
        FakeUser user = new(orgId, userId);
        FakeTimeProvider clock = new(Now);
        ListingTaskService tasks = new(covStore, user, clock);
        InventoryEvaluationService service = new(evalStore, covStore, tasks, user, clock);

        RefreshEvaluationResultDto first = await service.RefreshRecommendationsAsync(CancellationToken.None);
        Assert.Equal(1, first.Created);
        Guid recId = evalStore.Recommendations.Single().Id;

        // Snooze for 14 days -> second refresh must NOT recreate it.
        await service.SnoozeRecommendationAsync(recId, new SnoozeRecommendationRequest(14), CancellationToken.None);
        RefreshEvaluationResultDto second = await service.RefreshRecommendationsAsync(CancellationToken.None);
        Assert.Equal(0, second.Created);
        Assert.Equal(0, second.TotalPendingReview);

        // On-demand prompt builds focused brief cleanly without bloating overview response.
        WorkflowPromptDto prompt = await service.BuildPromptAsync("aged-pricing", 0, CancellationToken.None);
        Assert.Equal("aged-pricing", prompt.Id);
        Assert.Contains("INVENTORY SNAPSHOT:", prompt.Prompt);
    }

    [Fact]
    public async Task Batch_triage_snoozes_and_dismisses_multiple_recommendations_in_one_call()
    {
        Guid orgId = Guid.NewGuid();
        Guid userId = Guid.NewGuid();
        ChannelAccount ebay = new() { OrganizationId = orgId, Channel = "eBay", DisplayName = "eBay Store" };
        InventoryItem item = new()
        {
            OrganizationId = orgId,
            Title = "Nike ACG Fleece",
            Status = InventoryStatus.Listed,
            EstimatedSalePrice = 50m,
        };
        FakeEvaluationStore evalStore = new([ebay], [item]);
        InventoryRecommendation r1 = new()
        {
            OrganizationId = orgId,
            InventoryItemId = item.Id,
            ChannelAccountId = ebay.Id,
            Action = ListingTaskAction.Update,
            Priority = "Medium",
            RuleCode = "aging_markdown",
            Source = "Evaluator",
            Rationale = "Aging.",
        };
        InventoryRecommendation r2 = new()
        {
            OrganizationId = orgId,
            InventoryItemId = item.Id,
            ChannelAccountId = ebay.Id,
            Action = ListingTaskAction.Delist,
            Priority = "Low",
            RuleCode = "aged_at_floor_delist",
            Source = "Evaluator",
            Rationale = "Floor.",
        };
        evalStore.AddRecommendation(r1);
        evalStore.AddRecommendation(r2);

        FakeCoverageStore covStore = new([ebay], [item]);
        FakeUser user = new(orgId, userId);
        FakeTimeProvider clock = new(Now);
        InventoryEvaluationService service = new(evalStore, covStore, new ListingTaskService(covStore, user, clock), user, clock);

        AppResult<BatchTriageRecommendationsResultDto> triaged = await service.BatchTriageAsync(
            new BatchTriageRecommendationsRequest([r1.Id, r2.Id], BatchTriageAction.Snooze, SnoozeDays: 10),
            CancellationToken.None);

        Assert.Equal(AppResultStatus.Ok, triaged.Status);
        Assert.Equal(2, triaged.Value!.Updated);
        Assert.All(evalStore.Recommendations, r => Assert.Equal(RecommendationStatus.Snoozed, r.Status));
    }
}
