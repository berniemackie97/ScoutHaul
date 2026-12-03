"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useSyncExtension } from "@/features/sync/use-sync-extension";

/** Opens an approved change through the extension in this browser, or says where it waits. */
export function useListingOpener() {
  const { status, openListingTask } = useSyncExtension();
  const router = useRouter();
  const ready = status.installed && status.paired;

  const open = useCallback(
    async (taskId: string): Promise<{ ok: boolean; message: string }> => {
      if (!ready) {
        return { ok: true, message: "Approved. Open it from HaulScout Sync in a connected browser." };
      }
      const outcome = await openListingTask(taskId);
      router.refresh();
      return outcome;
    },
    [ready, openListingTask, router],
  );

  return { ready, open };
}
