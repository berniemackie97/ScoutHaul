"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@overhaul/ui";
import { loopName, type LoopKind, type SyncScanRequest } from "@/features/sync/sync-model";

/** Compact scan trigger showing live queued/running state. */
export function ScanButton(props: {
  loop: LoopKind;
  open: SyncScanRequest | undefined;
  pending: boolean;
  primary?: boolean;
  onScan: () => void;
}) {
  const { loop, open, pending, primary, onScan } = props;
  const noun = loop === "Sales" ? "sales" : "listings";
  return (
    <Button
      size="sm"
      variant={primary ? "default" : "outline"}
      disabled={pending || open !== undefined}
      onClick={onScan}
    >
      {open?.status === "Running" ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Scanning {noun}…
        </>
      ) : open ? (
        <>{loopName(loop)} queued</>
      ) : (
        <>
          {primary ? <RefreshCw className="h-3.5 w-3.5" aria-hidden /> : null}
          Scan {noun}
        </>
      )}
    </Button>
  );
}
