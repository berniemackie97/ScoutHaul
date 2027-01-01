"use server";

import { revalidatePath } from "next/cache";
import type { components } from "@overhaul/api-client";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";

export type ProposalInput = components["schemas"]["AgentProposalInput"];
export type ProposalResult = components["schemas"]["ApplyEvaluationProposalsResultDto"];
export type PolicyRequest = components["schemas"]["UpdateEvaluationPolicyRequest"];
export type ExecutionMode = components["schemas"]["ListingExecutionMode"];

export type EvaluationActionResult = {
  ok: boolean;
  message: string;
  taskId?: string;
  result?: ProposalResult;
};

function refresh() {
  revalidatePath("/inventory/evaluation");
  revalidatePath("/channels/coverage");
  revalidatePath("/inventory/[id]", "page");
  revalidatePath("/work");
  revalidatePath("/");
}

export async function refreshEvaluation(): Promise<EvaluationActionResult> {
  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/refresh", {});
  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Could not refresh evaluation.") };
  }

  refresh();
  const d = response.data;
  const parts = [
    `${d.created ?? 0} new`,
    `${d.updated ?? 0} updated`,
    (d.superseded ?? 0) > 0 ? `${d.superseded} cleared` : null,
    (d.autoApproved ?? 0) > 0 ? `${d.autoApproved} auto-approved` : null,
  ].filter(Boolean);
  return {
    ok: true,
    message: `Evaluation refreshed (${parts.join(", ")}). ${d.totalPendingReview ?? 0} ready for review.`,
  };
}

export async function approveRecommendation(
  id: string,
  overrides: {
    price?: number | null;
    title?: string | null;
    description?: string | null;
    executionMode?: ExecutionMode;
    allowPossibleDuplicate?: boolean;
  } = {},
): Promise<EvaluationActionResult> {
  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/recommendations/{id}/approve", {
    params: { path: { id } },
    body: {
      price: overrides.price ?? null,
      title: overrides.title?.trim() || null,
      description: overrides.description?.trim() || null,
      executionMode: overrides.executionMode,
      allowPossibleDuplicate: overrides.allowPossibleDuplicate ?? false,
    },
  });
  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Recommendation could not be approved.") };
  }

  refresh();
  return {
    ok: true,
    taskId: response.data.id,
    message: response.data.executionMode === "Auto"
      ? `Queued for paced Auto execution on ${response.data.channel}.`
      : `Approved for ${response.data.channel}.`,
  };
}

export async function bulkApproveRecommendations(
  recommendationIds: string[],
  vettedOnly = true,
  executionModeOverride?: ExecutionMode,
): Promise<EvaluationActionResult> {
  if (recommendationIds.length === 0) {
    return { ok: false, message: "No recommendations selected." };
  }

  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/recommendations/approve-bulk", {
    body: { recommendationIds, vettedOnly, executionModeOverride },
  });
  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Bulk approval failed.") };
  }

  refresh();
  const approved = response.data.approved?.length ?? 0;
  const refused = response.data.refused?.length ?? 0;
  return {
    ok: approved > 0,
    message: approved > 0
      ? `Approved ${approved} listing change${approved === 1 ? "" : "s"}${refused > 0 ? ` (${refused} skipped)` : ""}.`
      : `None approved${refused > 0 ? ` (${refused} skipped)` : ""}.`,
  };
}

export async function dismissRecommendation(id: string, reason?: string): Promise<EvaluationActionResult> {
  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/recommendations/{id}/dismiss", {
    params: { path: { id } },
    body: { reason: reason?.trim() || null },
  });
  if (!response.response.ok) {
    return { ok: false, message: errorMessage((response as { error?: unknown }).error, "Could not dismiss recommendation.") };
  }

  refresh();
  return { ok: true, message: "Dismissed for 30 days." };
}

export async function snoozeRecommendation(id: string, days = 14): Promise<EvaluationActionResult> {
  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/recommendations/{id}/snooze", {
    params: { path: { id } },
    body: { days },
  });
  if (!response.response.ok) {
    return { ok: false, message: errorMessage((response as { error?: unknown }).error, "Could not snooze recommendation.") };
  }

  refresh();
  return { ok: true, message: `Snoozed for ${days} days.` };
}

export async function batchTriageRecommendations(
  recommendationIds: string[],
  action: "Snooze" | "Dismiss",
  snoozeDays = 14,
): Promise<EvaluationActionResult> {
  if (recommendationIds.length === 0) {
    return { ok: false, message: "No recommendations selected." };
  }

  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/recommendations/batch-triage", {
    body: { recommendationIds, action, snoozeDays },
  });
  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Batch action failed.") };
  }

  refresh();
  const count = response.data.updated ?? 0;
  return {
    ok: count > 0,
    message: action === "Snooze" ? `Snoozed ${count} for ${snoozeDays} days.` : `Dismissed ${count} recommendation${count === 1 ? "" : "s"}.`,
  };
}

export async function fetchWorkflowPrompt(
  focus: string,
  minAgeDays = 0,
): Promise<{ ok: true; prompt: string; itemCount: number } | { ok: false; message: string }> {
  const api = await getApiClient();
  const response = await api.GET("/api/inventory/evaluation/prompt", {
    params: { query: { focus, minAgeDays } },
  });
  if (!response.data?.prompt) {
    return { ok: false, message: errorMessage(response.error, "Could not build workflow prompt.") };
  }

  return { ok: true, prompt: response.data.prompt, itemCount: response.data.itemCount ?? 0 };
}

export async function updateEvaluationPolicy(policy: PolicyRequest): Promise<EvaluationActionResult> {
  const api = await getApiClient();
  const response = await api.PUT("/api/inventory/evaluation/policy", { body: policy });
  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Policy could not be saved.") };
  }

  refresh();
  return { ok: true, message: "Evaluation policy and guardrails saved." };
}

export async function applyEvaluationProposals(
  proposals: ProposalInput[],
  sourceAgent: string,
  dryRun: boolean,
  stageForReview = true,
): Promise<EvaluationActionResult> {
  if (proposals.length === 0) {
    return { ok: false, message: "No proposals to process." };
  }

  const api = await getApiClient();
  const response = await api.POST("/api/inventory/evaluation/proposals", {
    body: {
      proposals,
      sourceAgent: sourceAgent.trim() || "Agent",
      dryRun,
      stageForReview,
    },
  });

  if (!response.data) {
    return { ok: false, message: errorMessage(response.error, "Proposals could not be processed.") };
  }

  const data = response.data;
  if (!dryRun) {
    refresh();
  }

  const approvedCount = data.approved?.length ?? 0;
  const stagedCount = data.staged?.length ?? 0;
  const refusedCount = data.refused?.length ?? 0;
  const acceptedPreview = (data.previews ?? []).filter((p) => p.accepted).length;

  const message = dryRun
    ? `Vetted preview: ${acceptedPreview} valid, ${refusedCount} refused.`
    : stageForReview
      ? `Staged ${stagedCount} vetted proposal${stagedCount === 1 ? "" : "s"} into Guided Review${refusedCount > 0 ? ` (${refusedCount} refused)` : ""}.`
      : approvedCount > 0
        ? `Approved ${approvedCount} listing change${approvedCount === 1 ? "" : "s"}${refusedCount > 0 ? ` (${refusedCount} refused)` : ""}.`
        : `None were approved${refusedCount > 0 ? ` (${refusedCount} refused)` : ""}.`;

  return {
    ok: dryRun ? acceptedPreview > 0 : stageForReview ? stagedCount > 0 : approvedCount > 0,
    message,
    result: data,
  };
}
