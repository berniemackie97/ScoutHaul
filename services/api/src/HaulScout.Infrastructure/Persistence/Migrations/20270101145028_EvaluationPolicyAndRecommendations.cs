using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HaulScout.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class EvaluationPolicyAndRecommendations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CurrentDescription",
                table: "ChannelListings",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "CurrentTitle",
                table: "ChannelListings",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LastCopyChangedAt",
                table: "ChannelListings",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LastPriceChangedAt",
                table: "ChannelListings",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "InventoryEvaluationPolicies",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    AgingDays = table.Column<int>(type: "integer", nullable: false),
                    StaleDays = table.Column<int>(type: "integer", nullable: false),
                    AgedDays = table.Column<int>(type: "integer", nullable: false),
                    AgingMarkdownPercent = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    StaleMarkdownPercent = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    AgedMarkdownPercent = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    RepriceCooldownDays = table.Column<int>(type: "integer", nullable: false),
                    MinProfitMarginPercent = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    MinNetProfitDollars = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: false),
                    MaxSingleDropPercent = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    AutoApproveSafeMarkdowns = table.Column<bool>(type: "boolean", nullable: false),
                    AutoApproveDelistsOnSold = table.Column<bool>(type: "boolean", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InventoryEvaluationPolicies", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "InventoryRecommendations",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    InventoryItemId = table.Column<Guid>(type: "uuid", nullable: false),
                    ChannelAccountId = table.Column<Guid>(type: "uuid", nullable: false),
                    Action = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    Status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Category = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    Priority = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    ConfidenceScore = table.Column<int>(type: "integer", nullable: false),
                    VettingPassed = table.Column<bool>(type: "boolean", nullable: false),
                    CurrentPrice = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    SuggestedPrice = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    CurrentTitle = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    SuggestedTitle = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    CurrentDescription = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    SuggestedDescription = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: true),
                    EstimatedNetProceeds = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    EstimatedProfit = table.Column<decimal>(type: "numeric(12,2)", precision: 12, scale: 2, nullable: true),
                    EstimatedMarginPercent = table.Column<decimal>(type: "numeric(7,2)", precision: 7, scale: 2, nullable: true),
                    RuleCode = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    Source = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    Rationale = table.Column<string>(type: "character varying(600)", maxLength: 600, nullable: false),
                    EvidenceJson = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    GuardrailWarningsJson = table.Column<string>(type: "character varying(4000)", maxLength: 4000, nullable: false),
                    SnoozedUntil = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ReviewedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ReviewedByUserId = table.Column<Guid>(type: "uuid", nullable: true),
                    DismissReason = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: true),
                    ListingTaskId = table.Column<Guid>(type: "uuid", nullable: true),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_InventoryRecommendations", x => x.Id);
                    table.ForeignKey(
                        name: "FK_InventoryRecommendations_ChannelAccounts_ChannelAccountId",
                        column: x => x.ChannelAccountId,
                        principalTable: "ChannelAccounts",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_InventoryRecommendations_InventoryItems_InventoryItemId",
                        column: x => x.InventoryItemId,
                        principalTable: "InventoryItems",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_InventoryEvaluationPolicies_OrganizationId",
                table: "InventoryEvaluationPolicies",
                column: "OrganizationId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_InventoryRecommendations_ChannelAccountId",
                table: "InventoryRecommendations",
                column: "ChannelAccountId");

            migrationBuilder.CreateIndex(
                name: "IX_InventoryRecommendations_InventoryItemId",
                table: "InventoryRecommendations",
                column: "InventoryItemId");

            migrationBuilder.CreateIndex(
                name: "IX_InventoryRecommendations_OrganizationId_InventoryItemId_Cha~",
                table: "InventoryRecommendations",
                columns: new[] { "OrganizationId", "InventoryItemId", "ChannelAccountId" });

            migrationBuilder.CreateIndex(
                name: "IX_InventoryRecommendations_OrganizationId_Status",
                table: "InventoryRecommendations",
                columns: new[] { "OrganizationId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "InventoryEvaluationPolicies");

            migrationBuilder.DropTable(
                name: "InventoryRecommendations");

            migrationBuilder.DropColumn(
                name: "CurrentDescription",
                table: "ChannelListings");

            migrationBuilder.DropColumn(
                name: "CurrentTitle",
                table: "ChannelListings");

            migrationBuilder.DropColumn(
                name: "LastCopyChangedAt",
                table: "ChannelListings");

            migrationBuilder.DropColumn(
                name: "LastPriceChangedAt",
                table: "ChannelListings");
        }
    }
}
