"use client";

import { Images } from "lucide-react";
import { Card } from "@overhaul/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { photoSyncSummary, type SyncOverview } from "@/features/sync/sync-model";
import { setPhotoSync, type SyncActionResult } from "./actions";
import { TEXT } from "./sync-chrome";

/**
 * Compact switch card for mirroring marketplace listing photos onto inventory items.
 */
export function PhotoSync(props: {
  photos: SyncOverview["photos"];
  pending: boolean;
  onRun: (action: () => Promise<SyncActionResult>, wakeAfter?: boolean) => void;
}) {
  const { photos, pending, onRun } = props;
  const on = photos?.enabled === true;
  const summary = photoSyncSummary(photos);
  const { confirm, dialog } = useConfirm();

  const toggle = async () => {
    if (on) {
      onRun(() => setPhotoSync(false));
      return;
    }
    const ok = await confirm({
      title: "Keep item photos in step with their marketplace listings?",
      description:
        "Each linked item takes photos from its richest listing, in that listing's order. Photos uploaded directly in HaulScout for those items are replaced.",
      confirmLabel: "Enable photo sync",
    });
    if (ok) onRun(() => setPhotoSync(true));
  };

  return (
    <Card className="flex items-start justify-between gap-4 p-4">
      {dialog}
      <div className="flex min-w-0 items-start gap-3">
        <div className="bg-muted text-muted-foreground mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
          <Images className="h-4 w-4" aria-hidden />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-foreground">Mirror listing photos</p>
            <span className={`text-xs font-medium ${TEXT[summary.tone]}`}>{summary.text}</span>
          </div>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Automatically imports photos from whichever marketplace listing has the most images—never reduces photo count.
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Mirror listing photos"
        disabled={pending}
        onClick={toggle}
        className={`focus-visible:ring-ring relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 ${
          on ? "bg-primary" : "bg-slate-200"
        }`}
      >
        <span
          aria-hidden
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
            on ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </Card>
  );
}
