"use client";

import { Loader2, ScanLine } from "lucide-react";
import { Button } from "@overhaul/ui";
import { loopName, type LoopKind, type SyncScanRequest } from "@/features/sync/sync-model";

/** A scan button that shows its scan under way — queued, or running — instead of offering it twice. */
export function ScanButton(props: { loop: LoopKind; open: SyncScanRequest | undefined; pending: boolean; primary?: boolean; onScan: () => void }) {
  const { loop, open, pending, primary, onScan } = props;
  const noun = loop === "Sales" ? "sales" : "listings";
  return (
    <Button size="sm" variant={primary ? "default" : "outline"} disabled={pending || open !== undefined} onClick={onScan}>
      {open?.status === "Running" ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> Scanning {noun}…
        </>
      ) : open ? (
        <>{loopName(loop)} scan queued</>
      ) : (
        <>
          {primary ? <ScanLine className="mr-2 h-4 w-4" aria-hidden /> : null} Scan {noun}
        </>
      )}
    </Button>
  );
}
