"use client";

import { useState, useTransition } from "react";
import type { components } from "@overhaul/api-client";
import { Button, Input, Notice, Textarea, formatCurrency } from "@overhaul/ui";
import { NativeSelect } from "@/components/native-select";
import { safely, type ActionOutcome } from "@/lib/safe-action";
import { approveListings, cancelListingTask, decideCoverage, findCandidates, matchListing, type CoverageOutcome } from "./actions";
import { isOpenGap, type CoverageCell, type CoverageTarget, type ListingAction } from "./coverage-model";
import { useListingOpener } from "./use-listing-opener";

type Candidate = components["schemas"]["CoverageCandidateDto"];
type ExecutionMode = components["schemas"]["ListingExecutionMode"];
type Outcome = ActionOutcome & Pick<CoverageOutcome, "possibleDuplicate">;

/** Runs coverage actions one at a time and keeps the last outcome to show. */
function useOutcome() {
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const run = (action: () => Promise<Outcome>) => startTransition(async () => setOutcome(await safely(action)));
  return { pending, outcome, run };
}

/** Approves one change and, in a connected browser (for Assisted mode), opens it at once. */
function useApprove() {
  const { open, ready } = useListingOpener();
  const approve = async (
    target: CoverageTarget,
    action: ListingAction,
    options: {
      price?: number | null;
      title?: string | null;
      description?: string | null;
      executionMode?: ExecutionMode | null;
      allowPossibleDuplicate?: boolean;
    } = {},
  ): Promise<Outcome> => {
    const approved = await approveListings([
      {
        ...target,
        action,
        price: options.price ?? null,
        title: options.title?.trim() || null,
        description: options.description?.trim() || null,
        executionMode: options.executionMode ?? undefined,
        allowPossibleDuplicate: options.allowPossibleDuplicate ?? false,
      },
    ]);
    const taskId = approved.taskIds?.[0];
    return approved.ok && taskId && options.executionMode !== "Auto" ? open(taskId) : approved;
  };
  return { approve, ready };
}

/** What can be done about one item on one account, in place: Post, Update (price/title/description), or Delist. */
export function ListingChange({ itemId, accountId, channel, cell, price }: { itemId: string; accountId: string; channel: string; cell: CoverageCell; price: number }) {
  const { approve, ready } = useApprove();
  const { pending, outcome, run } = useOutcome();
  const [amount, setAmount] = useState(price > 0 ? String(price) : "");
  const [editCopy, setEditCopy] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [customDescription, setCustomDescription] = useState("");
  const [mode, setMode] = useState<"" | ExecutionMode>("");
  const [marking, setMarking] = useState(false);
  const target: CoverageTarget = { inventoryItemId: itemId, channelAccountId: accountId };
  const value = amount.trim() === "" ? null : Number(amount);
  const valid = value === null || (Number.isFinite(value) && value > 0);
  const hasCopyEdit = customTitle.trim().length > 0 || customDescription.trim().length > 0;
  const verb = mode === "Auto" ? "Queue auto" : ready ? "Open" : "Approve";

  if (cell.taskId) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <ApprovedTaskActions taskId={cell.taskId} />
      </div>
    );
  }

  const gap = isOpenGap(cell);
  if (!gap && cell.state !== "Live" && cell.state !== "PendingDelist" && cell.state !== "Excluded") return null;

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {(gap || cell.state === "Live") && (
          <Input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            type="number"
            min="0.01"
            step="0.01"
            placeholder="Price"
            aria-label={`Price on ${channel}`}
            aria-invalid={!valid}
            className="h-9 w-28"
          />
        )}
        {(gap || cell.state === "Live" || cell.state === "PendingDelist") && (
          <NativeSelect
            value={mode}
            onChange={(event) => setMode(event.target.value as "" | ExecutionMode)}
            aria-label={`Execution mode on ${channel}`}
            className="h-9 w-auto text-xs"
          >
            <option value="">Account default</option>
            <option value="Assisted">Assisted</option>
            <option value="Auto">Auto (paced)</option>
          </NativeSelect>
        )}
        {(gap || cell.state === "Live") && (
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setEditCopy((v) => !v)}>
            {editCopy ? "Hide copy" : "Title / description"}
          </Button>
        )}
        {gap && (
          <>
            <Button
              type="button"
              size="sm"
              disabled={pending || !valid}
              onClick={() =>
                run(() =>
                  approve(target, "Post", {
                    price: value,
                    title: customTitle,
                    description: customDescription,
                    executionMode: mode || null,
                  }),
                )
              }
            >
              {verb} posting
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={pending} aria-expanded={marking} onClick={() => setMarking(!marking)}>
              Already listed
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => decideCoverage("NotHere", [target]))}>
              Not here
            </Button>
          </>
        )}
        {cell.state === "Live" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending || !valid || (value === null && !hasCopyEdit)}
            onClick={() =>
              run(() =>
                approve(target, "Update", {
                  price: value,
                  title: customTitle,
                  description: customDescription,
                  executionMode: mode || null,
                }),
              )
            }
          >
            {verb} update
          </Button>
        )}
        {(cell.state === "Live" || cell.state === "PendingDelist") && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => run(() => approve(target, "Delist", { executionMode: mode || null }))}
          >
            {verb} take-down
          </Button>
        )}
        {cell.state === "Excluded" && (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => decideCoverage("AskAgain", [target]))}>
            List here after all
          </Button>
        )}
      </div>
      {editCopy && (gap || cell.state === "Live") && (
        <div className="bg-muted/30 grid gap-2 rounded-md border p-3">
          <Input
            value={customTitle}
            onChange={(event) => setCustomTitle(event.target.value)}
            placeholder={`Custom title for ${channel} (leave blank to keep current)`}
            aria-label={`Title on ${channel}`}
            className="h-9"
          />
          <Textarea
            value={customDescription}
            onChange={(event) => setCustomDescription(event.target.value)}
            placeholder={`Custom description for ${channel} (leave blank to keep current)`}
            aria-label={`Description on ${channel}`}
            rows={3}
          />
        </div>
      )}
      {marking && <AlreadyListed target={target} channel={channel} price={valid ? value : null} />}
      {outcome && (
        <Notice tone={outcome.ok ? "success" : "destructive"}>
          {outcome.message}
          {outcome.possibleDuplicate && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="ml-2"
              disabled={pending}
              onClick={() =>
                run(() =>
                  approve(target, "Post", {
                    price: value,
                    title: customTitle,
                    description: customDescription,
                    executionMode: mode || null,
                    allowPossibleDuplicate: true,
                  }),
                )
              }
            >
              Post anyway
            </Button>
          )}
        </Notice>
      )}
    </div>
  );
}

/** Matches a listing already imported, or records one by its link — or neither, when all that is known is that it is there. */
function AlreadyListed({ target, channel, price }: { target: CoverageTarget; channel: string; price: number | null }) {
  const { pending, outcome, run } = useOutcome();
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [looking, startLooking] = useTransition();
  const [url, setUrl] = useState("");
  const look = () =>
    startLooking(async () => {
      try {
        setCandidates(await findCandidates(target.inventoryItemId ?? "", target.channelAccountId ?? ""));
      } catch {
        setCandidates([]);
      }
    });

  return (
    <div className="bg-muted/40 space-y-2 rounded-md border p-3 text-sm">
      {candidates === null ? (
        <Button type="button" size="sm" variant="secondary" disabled={looking} onClick={look}>
          {looking ? "Looking…" : "Look for it among imported listings"}
        </Button>
      ) : candidates.length === 0 ? (
        <p className="text-muted-foreground">No imported {channel} listing looks like this item.</p>
      ) : (
        <ul className="space-y-1">
          {candidates.map((candidate) => (
            <li key={candidate.platformListingId} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">
                {candidate.title} <span className="text-muted-foreground">{formatCurrency(candidate.price ?? 0)} · {candidate.score}% alike</span>
              </span>
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => matchListing(candidate.platformListingId ?? "", target.inventoryItemId ?? ""))}>
                This is it
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input value={url} onChange={(event) => setUrl(event.target.value)} type="url" placeholder={`Link to the ${channel} listing (optional)`} aria-label={`Link to the ${channel} listing`} className="h-9 min-w-56 flex-1" />
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => decideCoverage("AlreadyListed", [target], url, price))}>
          Mark as listed
        </Button>
      </div>
      {outcome && <Notice tone={outcome.ok ? "success" : "destructive"}>{outcome.message}</Notice>}
    </div>
  );
}

/** For a listing that must come down: opens it in HaulScout Sync, where the person ends it. */
export function ListingDelist({ target, channel }: { target: CoverageTarget; channel: string }) {
  const { approve, ready } = useApprove();
  const { pending, outcome, run } = useOutcome();
  return (
    <>
      <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => approve(target, "Delist"))}>
        {ready ? `Open on ${channel} with HaulScout Sync` : "Approve for HaulScout Sync"}
      </Button>
      {outcome && <Notice tone={outcome.ok ? "success" : "destructive"}>{outcome.message}</Notice>}
    </>
  );
}

/** An approved change: open it here, or take the approval back. */
export function ApprovedTaskActions({ taskId, onCancelled }: { taskId: string; onCancelled?: (outcome: ActionOutcome) => void }) {
  const { open, ready } = useListingOpener();
  const { pending, outcome, run } = useOutcome();
  return (
    <>
      {ready && (
        <Button type="button" size="sm" disabled={pending} onClick={() => run(() => open(taskId))}>
          Open it
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const cancelled = await cancelListingTask(taskId);
            if (cancelled.ok) onCancelled?.(cancelled);
            return cancelled;
          })
        }
      >
        Cancel approval
      </Button>
      {!ready && <span className="text-muted-foreground text-xs">Approved. Open it from HaulScout Sync in a connected browser.</span>}
      {outcome && <Notice tone={outcome.ok ? "success" : "destructive"}>{outcome.message}</Notice>}
    </>
  );
}
