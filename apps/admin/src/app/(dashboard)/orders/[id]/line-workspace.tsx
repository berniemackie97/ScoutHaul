"use client";

import { useState } from "react";
import { CornerUpLeft } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Badge, Button } from "@overhaul/ui";
import { RefundForm, RefundHistory, ReturnFlow, ReturnRequestForm } from "./line-workspace-parts";

type Refund = components["schemas"]["RefundDto"];
type ReturnDto = components["schemas"]["ReturnDto"];
type ReturnStatus = components["schemas"]["ReturnStatus"];

const OPEN_STATUSES: ReturnStatus[] = ["Requested", "LabelIssued", "Received"];

export function LineWorkspace({
  saleId,
  orderId,
  soldPrice,
  refunds,
  returns,
}: {
  saleId: string;
  orderId: string;
  soldPrice: number;
  refunds: Refund[];
  returns: ReturnDto[];
}) {
  const refundedItem = refunds.reduce((sum, r) => sum + (r.itemAmount ?? 0), 0);
  const remaining = Math.max(0, Math.round((soldPrice - refundedItem) * 100) / 100);
  const openReturn_ = returns.find((r) => r.status && OPEN_STATUSES.includes(r.status));
  const history = returns.filter((r) => r !== openReturn_);
  const [mode, setMode] = useState<"idle" | "refund" | "return">("idle");

  return (
    <div className="space-y-4">
      <RefundHistory refunds={refunds} saleId={saleId} orderId={orderId} />

      {openReturn_ ? (
        <ReturnFlow rma={openReturn_} orderId={orderId} saleId={saleId} remaining={remaining} />
      ) : mode === "refund" ? (
        <RefundForm
          saleId={saleId}
          orderId={orderId}
          remaining={remaining}
          onClose={() => setMode("idle")}
        />
      ) : mode === "return" ? (
        <ReturnRequestForm saleId={saleId} orderId={orderId} onClose={() => setMode("idle")} />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={remaining <= 0} onClick={() => setMode("refund")}>
            Issue refund
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setMode("return")}>
            <CornerUpLeft className="mr-1.5 h-3.5 w-3.5" /> Start return
          </Button>
          {remaining <= 0 && (
            <span className="text-muted-foreground text-xs">Fully refunded.</span>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {history.map((r) => (
            <Badge key={r.id} variant={r.status === "Refunded" ? "success" : "secondary"}>
              Return {r.status}
              {r.status === "Refunded" && r.restocked ? " · restocked" : ""}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
