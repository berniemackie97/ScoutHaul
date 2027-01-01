using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HaulScout.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class RepairHistoricalOrderAccuracy : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                -- 1. Clear placeholder tracking labels (e.g. eBay Seller Hub's "+ Add tracking") from both PlatformOrders and Orders.
                UPDATE "PlatformOrders"
                SET "TrackingNumber" = NULL,
                    "UpdatedAt" = now()
                WHERE "TrackingNumber" IS NOT NULL
                  AND (
                      trim("TrackingNumber") LIKE '+%'
                      OR lower("TrackingNumber") LIKE '%add tracking%'
                      OR ("TrackingNumber" LIKE '% %' AND "TrackingNumber" !~ '[0-9]')
                  );

                CREATE TEMP TABLE tracking_repair AS
                SELECT
                    o."Id" AS order_id,
                    o."OrganizationId" AS organization_id,
                    o."OrderNumber" AS order_number,
                    o."TrackingNumber" AS tracking_was
                FROM "Orders" o
                WHERE o."TrackingNumber" IS NOT NULL
                  AND (
                      trim(o."TrackingNumber") LIKE '+%'
                      OR lower(o."TrackingNumber") LIKE '%add tracking%'
                      OR (o."TrackingNumber" LIKE '% %' AND o."TrackingNumber" !~ '[0-9]')
                  );

                UPDATE "Orders" o
                SET "TrackingNumber" = NULL,
                    "UpdatedAt" = now()
                FROM tracking_repair r
                WHERE o."Id" = r.order_id;

                INSERT INTO "AuditLogs" ("Id", "CreatedAt", "UpdatedAt", "OrganizationId", "ActorUserId", "EntityName", "EntityId", "Action", "DetailsJson")
                SELECT gen_random_uuid(), now(), now(), r.organization_id, NULL, 'Order', r.order_id, 'OrderPlaceholderTrackingCleared',
                    jsonb_build_object(
                        'OrderNumber', r.order_number,
                        'Reason', 'Cleared marketplace UI placeholder tracking text.',
                        'Before', jsonb_build_object('TrackingNumber', r.tracking_was),
                        'After', jsonb_build_object('TrackingNumber', NULL))
                FROM tracking_repair r;

                -- 2. Restore cross-platform hijacked sales back to their legitimate empty Order (e.g. Poshmark Sonoma sale
                --    overwritten by a canceled eBay order that coalesced onto another eBay order via "+ Add tracking").
                CREATE TEMP TABLE hijacked_sale_repair AS
                WITH single_line_victims AS (
                    SELECT
                        po."Id" AS victim_platform_order_id,
                        po."OrganizationId" AS organization_id,
                        po."Platform" AS victim_platform,
                        po."ExternalOrderId" AS victim_external_order_id,
                        po."ReconciledSaleGroupId" AS victim_order_id,
                        po."ItemsSubtotal" AS victim_items_subtotal,
                        po."ShippingCharged" AS victim_shipping_charged,
                        po."FeeTotal" AS victim_fee_total,
                        COALESCE(po."SellerShippingCost", 0) AS victim_shipping_cost,
                        po."TaxCollected" AS victim_tax_collected,
                        po."TaxRemittedByPlatform" AS victim_tax_remitted,
                        po."OrderedAt" AS victim_ordered_at,
                        min(pol."InventoryItemId"::text)::uuid AS inventory_item_id
                    FROM "PlatformOrders" po
                    JOIN "PlatformOrderLines" pol ON pol."PlatformOrderId" = po."Id"
                    JOIN "Orders" vo ON vo."Id" = po."ReconciledSaleGroupId"
                    WHERE po."Status" = 'Reconciled'
                      AND po."CancelledOnPlatformAt" IS NULL
                      AND po."ReconciledSaleGroupId" IS NOT NULL
                      AND NOT EXISTS (
                          SELECT 1 FROM "Sales" vs WHERE vs."OrderId" = vo."Id"
                      )
                    GROUP BY po."Id", vo."Id"
                    HAVING count(pol."Id") = 1
                       AND count(pol."InventoryItemId") = 1
                )
                SELECT
                    v.*,
                    s."Id" AS sale_id,
                    s."OrderId" AS colliding_order_id,
                    s."Platform" AS colliding_platform,
                    s."SoldPrice" AS sold_price_was,
                    s."PlatformFees" AS fees_was,
                    s."NetProfit" AS net_was,
                    s."CostOfGoods" AS cost_of_goods,
                    s."SuppliesCost" AS supplies_cost,
                    s."OtherCosts" AS other_costs,
                    vo."OrderNumber" AS victim_order_number,
                    co."OrderNumber" AS colliding_order_number
                FROM single_line_victims v
                JOIN "Orders" vo ON vo."Id" = v.victim_order_id
                JOIN "Sales" s ON s."OrganizationId" = v.organization_id
                    AND s."InventoryItemId" = v.inventory_item_id
                    AND s."OrderId" IS NOT NULL
                    AND s."OrderId" <> v.victim_order_id
                    AND s."Platform" <> v.victim_platform
                    AND s."Status" <> 'Cancelled'
                    AND NOT EXISTS (SELECT 1 FROM "Refunds" rf WHERE rf."SaleId" = s."Id")
                    AND NOT EXISTS (SELECT 1 FROM "Returns" rt WHERE rt."SaleId" = s."Id")
                JOIN "Orders" co ON co."Id" = s."OrderId";

                UPDATE "Sales" s
                SET "OrderId" = r.victim_order_id,
                    "Platform" = r.victim_platform,
                    "SoldPrice" = r.victim_items_subtotal,
                    "ShippingCharged" = r.victim_shipping_charged,
                    "PlatformFees" = r.victim_fee_total,
                    "PaymentFees" = 0,
                    "ShippingCost" = r.victim_shipping_cost,
                    "SalesTaxCollected" = r.victim_tax_collected,
                    "TaxRemittedByPlatform" = r.victim_tax_remitted,
                    "SoldAt" = r.victim_ordered_at,
                    "NetProfit" = r.victim_items_subtotal + r.victim_shipping_charged
                                  - r.cost_of_goods - r.victim_fee_total - r.victim_shipping_cost
                                  - r.supplies_cost - r.other_costs,
                    "UpdatedAt" = now()
                FROM hijacked_sale_repair r
                WHERE s."Id" = r.sale_id;

                -- Move the OrderLine back from the colliding order to the victim order.
                UPDATE "OrderLines" ol
                SET "OrderId" = r.victim_order_id,
                    "UnitPrice" = r.victim_items_subtotal,
                    "LineTotal" = r.victim_items_subtotal,
                    "UpdatedAt" = now()
                FROM hijacked_sale_repair r
                WHERE ol."OrderId" = r.colliding_order_id
                  AND ol."InventoryItemId" = r.inventory_item_id;

                -- Recompute totals on both affected orders from their remaining sales.
                UPDATE "Orders" o
                SET "Subtotal" = COALESCE(agg.subtotal, 0),
                    "ShippingTotal" = COALESCE(agg.shipping, 0),
                    "TaxTotal" = COALESCE(agg.tax, 0),
                    "GrandTotal" = COALESCE(agg.subtotal, 0) + COALESCE(agg.shipping, 0) + COALESCE(agg.tax, 0),
                    "UpdatedAt" = now()
                FROM (
                    SELECT DISTINCT affected_order_id FROM (
                        SELECT victim_order_id AS affected_order_id FROM hijacked_sale_repair
                        UNION
                        SELECT colliding_order_id AS affected_order_id FROM hijacked_sale_repair
                    ) ids
                ) target
                LEFT JOIN (
                    SELECT
                        "OrderId",
                        SUM("SoldPrice") AS subtotal,
                        SUM("ShippingCharged") AS shipping,
                        SUM("SalesTaxCollected") AS tax
                    FROM "Sales"
                    WHERE "OrderId" IS NOT NULL
                    GROUP BY "OrderId"
                ) agg ON agg."OrderId" = target.affected_order_id
                WHERE o."Id" = target.affected_order_id;

                -- Detach the colliding PlatformOrder (whose external order id differs from the colliding Order it merged into)
                -- so it can be cleanly set aside when its marketplace cancellation is synced.
                UPDATE "PlatformOrders" po
                SET "Status" = 'Imported',
                    "ReconciledSaleGroupId" = NULL,
                    "ReconciledAt" = NULL,
                    "UpdatedAt" = now()
                FROM hijacked_sale_repair r
                JOIN "Orders" co ON co."Id" = r.colliding_order_id
                WHERE po."OrganizationId" = r.organization_id
                  AND po."ReconciledSaleGroupId" = r.colliding_order_id
                  AND po."ExternalOrderId" IS DISTINCT FROM co."ExternalOrderId"
                  AND EXISTS (
                      SELECT 1 FROM "PlatformOrderLines" pol
                      WHERE pol."PlatformOrderId" = po."Id"
                        AND pol."InventoryItemId" = r.inventory_item_id
                  );

                INSERT INTO "AuditLogs" ("Id", "CreatedAt", "UpdatedAt", "OrganizationId", "ActorUserId", "EntityName", "EntityId", "Action", "DetailsJson")
                SELECT gen_random_uuid(), now(), now(), r.organization_id, NULL, 'Order', r.victim_order_id, 'HijackedSaleRestored',
                    jsonb_build_object(
                        'VictimOrderNumber', r.victim_order_number,
                        'CollidingOrderNumber', r.colliding_order_number,
                        'SaleId', r.sale_id,
                        'Reason', 'Restored legitimate marketplace sale that had been overwritten during cross-platform reconciliation collision.',
                        'Before', jsonb_build_object('OrderId', r.colliding_order_id, 'Platform', r.colliding_platform, 'SoldPrice', r.sold_price_was, 'PlatformFees', r.fees_was, 'NetProfit', r.net_was),
                        'After', jsonb_build_object('OrderId', r.victim_order_id, 'Platform', r.victim_platform, 'SoldPrice', r.victim_items_subtotal, 'PlatformFees', r.victim_fee_total))
                FROM hijacked_sale_repair r;

                -- 3. Restore original Placed (CreatedAt) timestamp on marketplace Orders clobbered to import time by StampEntities.
                CREATE TEMP TABLE placed_date_repair AS
                SELECT
                    o."Id" AS order_id,
                    o."OrganizationId" AS organization_id,
                    o."OrderNumber" AS order_number,
                    o."CreatedAt" AS created_was,
                    LEAST(
                        COALESCE(o."PaidAt", p."OrderedAt", o."CreatedAt"),
                        COALESCE(p."OrderedAt", o."PaidAt", o."CreatedAt")
                    ) AS created_now
                FROM "Orders" o
                LEFT JOIN LATERAL (
                    SELECT po."OrderedAt"
                    FROM "PlatformOrders" po
                    WHERE po."OrganizationId" = o."OrganizationId"
                      AND po."Platform" = o."Channel"
                      AND po."ExternalOrderId" = o."ExternalOrderId"
                    LIMIT 1
                ) p ON TRUE
                WHERE o."Channel" <> 'Storefront'
                  AND o."CreatedAt" > LEAST(
                          COALESCE(o."PaidAt", p."OrderedAt", o."CreatedAt"),
                          COALESCE(p."OrderedAt", o."PaidAt", o."CreatedAt")
                      ) + interval '5 minutes';

                UPDATE "Orders" o
                SET "CreatedAt" = r.created_now,
                    "UpdatedAt" = now()
                FROM placed_date_repair r
                WHERE o."Id" = r.order_id;

                INSERT INTO "AuditLogs" ("Id", "CreatedAt", "UpdatedAt", "OrganizationId", "ActorUserId", "EntityName", "EntityId", "Action", "DetailsJson")
                SELECT gen_random_uuid(), now(), now(), r.organization_id, NULL, 'Order', r.order_id, 'OrderPlacedDateRepaired',
                    jsonb_build_object(
                        'OrderNumber', r.order_number,
                        'Reason', 'Restored marketplace order placement date overwritten to reconciliation time.',
                        'Before', jsonb_build_object('CreatedAt', r.created_was),
                        'After', jsonb_build_object('CreatedAt', r.created_now))
                FROM placed_date_repair r;

                -- 4. Propagate PlatformOrder.FulfillmentStage (3=Shipped, 4=Delivered) onto non-cancelled Orders still stuck at Paid/Unfulfilled.
                CREATE TEMP TABLE fulfillment_stage_repair AS
                SELECT
                    o."Id" AS order_id,
                    o."OrganizationId" AS organization_id,
                    o."OrderNumber" AS order_number,
                    o."Status" AS status_was,
                    CASE WHEN p."FulfillmentStage" = 4 THEN 'Delivered' ELSE 'Shipped' END AS status_now
                FROM "Orders" o
                JOIN LATERAL (
                    SELECT po."FulfillmentStage"
                    FROM "PlatformOrders" po
                    WHERE po."OrganizationId" = o."OrganizationId"
                      AND po."Platform" = o."Channel"
                      AND po."ExternalOrderId" = o."ExternalOrderId"
                    LIMIT 1
                ) p ON TRUE
                WHERE p."FulfillmentStage" IN (3, 4)
                  AND o."Status" NOT IN ('Cancelled', 'Refunded', 'Delivered')
                  AND (p."FulfillmentStage" = 4 OR o."Status" <> 'Shipped')
                  AND EXISTS (SELECT 1 FROM "OrderLines" ol WHERE ol."OrderId" = o."Id");

                UPDATE "Orders" o
                SET "Status" = r.status_now,
                    "FulfillmentStatus" = 'Fulfilled',
                    "UpdatedAt" = now()
                FROM fulfillment_stage_repair r
                WHERE o."Id" = r.order_id;

                INSERT INTO "AuditLogs" ("Id", "CreatedAt", "UpdatedAt", "OrganizationId", "ActorUserId", "EntityName", "EntityId", "Action", "DetailsJson")
                SELECT gen_random_uuid(), now(), now(), r.organization_id, NULL, 'Order', r.order_id, 'OrderFulfillmentStageRepaired',
                    jsonb_build_object(
                        'OrderNumber', r.order_number,
                        'Reason', 'Propagated marketplace Shipped/Delivered stage onto reconciled Order.',
                        'Before', jsonb_build_object('Status', r.status_was),
                        'After', jsonb_build_object('Status', r.status_now, 'FulfillmentStatus', 'Fulfilled'))
                FROM fulfillment_stage_repair r;

                -- 5. Close orphaned 0-sale Orders ONLY when their marketplace PlatformOrder was explicitly cancelled on the platform.
                CREATE TEMP TABLE orphan_cancelled_repair AS
                SELECT
                    o."Id" AS order_id,
                    o."OrganizationId" AS organization_id,
                    o."OrderNumber" AS order_number,
                    o."Status" AS status_was,
                    COALESCE(o."CancelledAt", p."CancelledOnPlatformAt", now()) AS cancelled_now
                FROM "Orders" o
                JOIN LATERAL (
                    SELECT po."CancelledOnPlatformAt"
                    FROM "PlatformOrders" po
                    WHERE po."OrganizationId" = o."OrganizationId"
                      AND po."Platform" = o."Channel"
                      AND po."ExternalOrderId" = o."ExternalOrderId"
                      AND po."CancelledOnPlatformAt" IS NOT NULL
                    LIMIT 1
                ) p ON TRUE
                WHERE o."Channel" <> 'Storefront'
                  AND o."Status" NOT IN ('Cancelled', 'Refunded')
                  AND NOT EXISTS (SELECT 1 FROM "Sales" s WHERE s."OrderId" = o."Id" AND s."Status" <> 'Cancelled');

                UPDATE "Orders" o
                SET "Status" = 'Cancelled',
                    "CancelledAt" = r.cancelled_now,
                    "UpdatedAt" = now()
                FROM orphan_cancelled_repair r
                WHERE o."Id" = r.order_id;

                INSERT INTO "AuditLogs" ("Id", "CreatedAt", "UpdatedAt", "OrganizationId", "ActorUserId", "EntityName", "EntityId", "Action", "DetailsJson")
                SELECT gen_random_uuid(), now(), now(), r.organization_id, NULL, 'Order', r.order_id, 'OrphanCancelledOrderClosed',
                    jsonb_build_object(
                        'OrderNumber', r.order_number,
                        'Reason', 'Closed 0-sale marketplace order whose PlatformOrder was cancelled on the platform.',
                        'Before', jsonb_build_object('Status', r.status_was),
                        'After', jsonb_build_object('Status', 'Cancelled', 'CancelledAt', r.cancelled_now))
                FROM orphan_cancelled_repair r;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {

        }
    }
}
