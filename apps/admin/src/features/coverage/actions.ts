"use server";

import { revalidatePath } from "next/cache";
import type { components } from "@overhaul/api-client";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { outcomeMessage, type CoverageTarget } from "./coverage-model";

export type CoverageOutcome = { ok: boolean; message: string; taskIds?: string[]; possibleDuplicate?: boolean };
type Candidate = components["schemas"]["CoverageCandidateDto"];
type TaskInput = components["schemas"]["ApproveListingTaskInput"];
type Decision = components["schemas"]["CoverageDecision"];

function refresh() {
  revalidatePath("/");
  revalidatePath("/work");
  revalidatePath("/channels/coverage");
  revalidatePath("/inventory/[id]", "page");
}

export async function approveListings(tasks: TaskInput[]): Promise<CoverageOutcome> {
  const api = await getApiClient();
  const result = await api.POST("/api/listing-tasks", { body: { tasks } });
  if (!result.data) return { ok: false, message: errorMessage(result.error, "Those could not be approved.") };
  const approved = result.data.approved ?? [];
  const refused = result.data.refused ?? [];
  refresh();
  return {
    ok: approved.length > 0,
    message: outcomeMessage(approved.length, "approved", refused),
    taskIds: approved.flatMap((task) => (task.id ? [task.id] : [])),
    possibleDuplicate: refused.some((refusal) => refusal.possibleDuplicate),
  };
}

export async function decideCoverage(decision: Decision, targets: CoverageTarget[], url?: string, price?: number | null): Promise<CoverageOutcome> {
  const api = await getApiClient();
  const result = await api.POST("/api/channel-coverage/decisions", { body: { decision, targets, url: url?.trim() || null, price: price ?? null } });
  if (!result.data) return { ok: false, message: errorMessage(result.error, "That could not be saved.") };
  const what = decision === "AlreadyListed" ? "marked listed" : decision === "NotHere" ? "set aside" : "brought back";
  refresh();
  return { ok: (result.data.changed ?? 0) > 0, message: outcomeMessage(result.data.changed ?? 0, what, result.data.refused ?? []) };
}

/** Links an imported listing to the item it already is. */
export async function matchListing(platformListingId: string, inventoryItemId: string): Promise<CoverageOutcome> {
  const api = await getApiClient();
  const result = await api.POST("/api/platform-listings/{id}/reconcile", {
    params: { path: { id: platformListingId } },
    body: { inventoryItemId, createNewItem: false },
  });
  if (!result.data) return { ok: false, message: errorMessage(result.error, "That listing could not be matched.") };
  refresh();
  return { ok: true, message: "Matched to the listing already there." };
}

export async function cancelListingTask(taskId: string): Promise<CoverageOutcome> {
  const api = await getApiClient();
  const result = await api.POST("/api/listing-tasks/{taskId}/cancel", { params: { path: { taskId } } });
  if (!result.data) return { ok: false, message: errorMessage(result.error, "That could not be cancelled.") };
  refresh();
  return { ok: true, message: "Cancelled." };
}

export async function findCandidates(itemId: string, accountId: string): Promise<Candidate[]> {
  const api = await getApiClient();
  const { data } = await api.GET("/api/channel-coverage/items/{itemId}/accounts/{accountId}/candidates", { params: { path: { itemId, accountId } } });
  return data ?? [];
}
