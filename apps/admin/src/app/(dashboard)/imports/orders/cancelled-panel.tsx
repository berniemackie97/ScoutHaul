"use client";

import { useActionState, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { Badge, Button, Card, formatCurrency, formatDate } from "@overhaul/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { resolveCancellation, type ActionResult } from "./actions";

type PlatformOrder = components["schemas"]["PlatformOrderDto"];

const idle: ActionResult = { ok: true, message: "" };

/**
 * Orders a marketplace cancelled after they had already been recorded as sales. Undoing a sale moves stock and
 * money, so sync never does it on its own — this is where that gets answered.
 */
export function CancelledAfterSalePanel({ orders }: { orders: PlatformOrder[] }) {
  if (orders.length === 0) {
    return null;
  }

  return (
    <section className="space-y-3" aria-labelledby="cancelled-heading">
      <h2 id="cancelled-heading" className="text-sm font-semibold">
        Cancelled after they were recorded as sales
      </h2>
      <p className="text-muted-foreground text-sm">
        The marketplace reported a cancellation or full refund on these sales. Reverse a sale that never settled when
        its items are back in stock (items already sold on another live sale will not be restocked). If you kept the
        payout — such as marketplace or carrier compensation for a lost parcel — keep the sale and record why below.
      </p>
      <div className="grid gap-3">
        {orders.map((order) => (
          <CancelledOrder key={order.id} order={order} />
        ))}
      </div>
    </section>
  );
}

function CancelledOrder({ order }: { order: PlatformOrder }) {
  const [state, submit, pending] = useActionState(resolveCancellation, idle);
  const [note, setNote] = useState("");
  const [nonRefundableFee, setNonRefundableFee] = useState("");
  const { confirm, dialog } = useConfirm();

  return (
    <Card className="space-y-3 p-4">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="text-sm">
            <p className="font-medium">
              {order.platform} order {order.externalOrderId}
            </p>
            <p className="text-muted-foreground text-xs">
              {order.buyerName ?? order.buyerReference ?? "Buyer unknown"} · ordered {formatDate(order.orderedAt)} ·{" "}
              {formatCurrency(order.itemsSubtotal)}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              Reported by {order.platform} {order.cancelledOnPlatformAt ? formatDate(order.cancelledOnPlatformAt) : ""}
            </p>
          </div>
        </div>
        <Badge variant="warning">Needs a decision</Badge>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">Quick reason:</span>
        <button
          type="button"
          onClick={() => setNote(`Lost in transit — ${order.platform} compensated seller payout in wallet`)}
          className="hover:bg-muted text-muted-foreground hover:text-foreground rounded-md border px-2 py-0.5 transition-colors"
        >
          Compensated carrier loss
        </button>
        <button
          type="button"
          onClick={() => setNote("Buyer paid outside marketplace — sale stands")}
          className="hover:bg-muted text-muted-foreground hover:text-foreground rounded-md border px-2 py-0.5 transition-colors"
        >
          Paid outside marketplace
        </button>
      </div>

      <form action={submit} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="orderId" value={order.id} />
        <label className="grow text-xs">
          <span className="text-muted-foreground">Reason (required to keep the sale)</span>
          <input
            name="note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              // Enter in a text field submits through the first button, which here undoes the sale. Undoing a sale
              // is not something anyone should do by pressing Enter while typing their reason for keeping it.
              if (event.key === "Enter") event.preventDefault();
            }}
            className="mt-1 h-9 w-full rounded-md border px-2 text-sm"
            placeholder="e.g. lost in transit — marketplace compensated payout"
          />
        </label>
        <label className="w-40 text-xs">
          <span className="text-muted-foreground">Non-refundable fee ($)</span>
          <input
            name="nonRefundableFee"
            type="number"
            min="0"
            step="0.01"
            value={nonRefundableFee}
            onChange={(event) => setNonRefundableFee(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            className="mt-1 h-9 w-full rounded-md border px-2 text-sm tabular-nums"
            placeholder="0.00"
          />
        </label>
        <Button
          type="submit"
          name="outcome"
          value="Reversed"
          variant="destructive"
          size="sm"
          disabled={pending}
          onClick={async (event) => {
            event.preventDefault();
            const form = event.currentTarget.form;
            const ok = await confirm({
              title: `Reverse & restock ${order.platform} order ${order.externalOrderId}?`,
              description: "The sale is reversed and any item not on another live sale goes back into available stock.",
              confirmLabel: "Reverse & restock",
              destructive: true,
            });
            if (ok && form) {
              const outcome = document.createElement("input");
              outcome.type = "hidden";
              outcome.name = "outcome";
              outcome.value = "Reversed";
              const restock = document.createElement("input");
              restock.type = "hidden";
              restock.name = "restockInventory";
              restock.value = "true";
              form.append(outcome, restock);
              form.requestSubmit();
              outcome.remove();
              restock.remove();
            }
          }}
        >
          Reverse &amp; restock
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={async (event) => {
            const form = event.currentTarget.form;
            const ok = await confirm({
              title: `Reverse ${order.platform} order ${order.externalOrderId} without restocking?`,
              description: "The sale revenue and profit are reversed, while the item stays out of available stock (use when stock is lost, damaged, or not confirmed physically).",
              confirmLabel: "Reverse (don't restock)",
              destructive: true,
            });
            if (ok && form) {
              const outcome = document.createElement("input");
              outcome.type = "hidden";
              outcome.name = "outcome";
              outcome.value = "Reversed";
              const restock = document.createElement("input");
              restock.type = "hidden";
              restock.name = "restockInventory";
              restock.value = "false";
              form.append(outcome, restock);
              form.requestSubmit();
              outcome.remove();
              restock.remove();
            }
          }}
        >
          Reverse (don&apos;t restock)
        </Button>
        <Button type="submit" name="outcome" value="Kept" variant="outline" size="sm" disabled={pending || note.trim().length === 0}>
          Keep the sale
        </Button>
      </form>

      {state.message ? (
        <p className={`text-xs ${state.ok ? "text-success" : "text-warning"}`} aria-live="polite">
          {state.message}
        </p>
      ) : null}
    </Card>
  );
}
