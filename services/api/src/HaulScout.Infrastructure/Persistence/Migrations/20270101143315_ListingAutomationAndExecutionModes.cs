using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HaulScout.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ListingAutomationAndExecutionModes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Description",
                table: "ListingTasks",
                type: "character varying(4000)",
                maxLength: 4000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ExecutionMode",
                table: "ListingTasks",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "Assisted");

            migrationBuilder.AddColumn<string>(
                name: "Rationale",
                table: "ListingTasks",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Source",
                table: "ListingTasks",
                type: "character varying(60)",
                maxLength: 60,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Title",
                table: "ListingTasks",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "DelistExecutionMode",
                table: "ChannelAccounts",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "Assisted");

            migrationBuilder.AddColumn<string>(
                name: "PostExecutionMode",
                table: "ChannelAccounts",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "Assisted");

            migrationBuilder.AddColumn<string>(
                name: "UpdateExecutionMode",
                table: "ChannelAccounts",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "Assisted");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Description",
                table: "ListingTasks");

            migrationBuilder.DropColumn(
                name: "ExecutionMode",
                table: "ListingTasks");

            migrationBuilder.DropColumn(
                name: "Rationale",
                table: "ListingTasks");

            migrationBuilder.DropColumn(
                name: "Source",
                table: "ListingTasks");

            migrationBuilder.DropColumn(
                name: "Title",
                table: "ListingTasks");

            migrationBuilder.DropColumn(
                name: "DelistExecutionMode",
                table: "ChannelAccounts");

            migrationBuilder.DropColumn(
                name: "PostExecutionMode",
                table: "ChannelAccounts");

            migrationBuilder.DropColumn(
                name: "UpdateExecutionMode",
                table: "ChannelAccounts");
        }
    }
}
