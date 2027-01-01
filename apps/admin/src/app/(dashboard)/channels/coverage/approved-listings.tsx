"use client";

import { Badge, Card, formatCurrency } from "@overhaul/ui";
import { ApprovedTaskActions } from "@/features/coverage/listing-change";
import { actionName, type ListingTask } from "@/features/coverage/coverage-model";

const shown = 20;

/** Changes approved and not yet finished on the marketplace. */
export function ApprovedListings({ tasks }: { tasks: ListingTask[] }) {
  return (
    <Card className="p-5">
      <h2 className="font-semibold">Approved, waiting on you</h2>
      <ul className="mt-3 divide-y">
        {tasks.slice(0, shown).map((task) => (
          <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-medium">{task.itemTitle}</p>
                {task.executionMode === "Auto" && <Badge variant="info">Auto (paced)</Badge>}
                {task.source && task.source !== "Operator" && <Badge variant="secondary">{task.source}</Badge>}
              </div>
              <p className="text-muted-foreground text-xs">
                {actionName(task.action, task.channel)} · {task.accountName}
                {task.price != null ? ` · ${formatCurrency(task.price)}` : ""}
                {task.title ? " · new title" : ""}
                {task.description ? " · new description" : ""}
                {task.rationale ? ` · ${task.rationale}` : ""}
                {task.message ? ` · ${task.message}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {task.status === "Open" && <Badge variant="info">Open in a browser</Badge>}
              <ApprovedTaskActions taskId={task.id ?? ""} />
            </div>
          </li>
        ))}
      </ul>
      {tasks.length > shown && <p className="text-muted-foreground mt-2 text-xs">{tasks.length - shown} more after these.</p>}
    </Card>
  );
}
