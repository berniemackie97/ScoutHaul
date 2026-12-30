"use client";

import { Images } from "lucide-react";
import { Button } from "@overhaul/ui";
import { useConfirm } from "@/components/confirm-dialog";
import { photoSyncSummary, type SyncOverview } from "@/features/sync/sync-model";
import { setPhotoSync, type SyncActionResult } from "./actions";
import { TEXT } from "./sync-chrome";

/**
 * Whether item photos follow their marketplace listings. One switch for the business: an item's photos come from
 * whichever of its listings shows the most of them, so there is nothing to choose per marketplace.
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

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
      {dialog}
      <div className="flex items-start gap-2">
        <Images className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="text-sm">
          <p className="font-medium">Item photos follow their listings</p>
          <p className={`text-xs ${TEXT[summary.tone]}`}>{summary.text}</p>
          <p className="text-muted-foreground mt-1 text-xs">
            An item listed in more than one place takes its photos from the listing showing the most of them, so
            turning this on can never leave an item with fewer photos than it has now.
          </p>
        </div>
      </div>
      <Button
        variant={on ? "outline" : "default"}
        size="sm"
        disabled={pending}
        onClick={async () => {
          if (on) {
            onRun(() => setPhotoSync(false));
            return;
          }
          const ok = await confirm({
            title: "Keep item photos in step with their marketplace listings?",
            description:
              "Each linked item shows the photos its richest listing shows, in that listing's order. Photos uploaded in HaulScout for those items are replaced.",
            confirmLabel: "Follow listing photos",
          });
          if (ok) onRun(() => setPhotoSync(true));
        }}
      >
        {on ? "Stop following listings" : "Follow listing photos"}
      </Button>
    </div>
  );
}
