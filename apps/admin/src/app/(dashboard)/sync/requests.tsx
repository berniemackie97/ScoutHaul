"use client";

import Link from "next/link";
import { CircleAlert, Loader2 } from "lucide-react";
import { Badge, Button, Card } from "@overhaul/ui";
import { ago, loopName, requestStatus, type SyncAccount, type SyncScanRequest } from "@/features/sync/sync-model";
import { cancelScan, type SyncActionResult } from "./actions";
import { BADGE } from "./sync-chrome";

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export function Requests(props: {
  requests: SyncScanRequest[];
  accounts: SyncAccount[];
  anyOnline: boolean;
  now: Date;
  pending: boolean;
  onRun: (action: () => Promise<SyncActionResult>) => void;
}) {
  const { requests, accounts, anyOnline, now, pending, onRun } = props;
  return (
    <section aria-labelledby="scans-heading">
      <Card className="overflow-hidden">
        <div className="bg-muted/30 flex items-center justify-between gap-2 border-b px-5 py-3">
          <h2 id="scans-heading" className="text-sm font-semibold">
            Scan queue
          </h2>
          <span className="text-muted-foreground text-xs tabular-nums">{requests.length} recent</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/20 text-muted-foreground border-b text-left text-[11px] font-semibold uppercase tracking-[0.06em]">
              <tr>
                <th className="px-5 py-2.5">Account</th>
                <th className="px-4 py-2.5">Scope</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Requested</th>
                <th className="px-5 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {requests.map((request) => {
                const status = requestStatus(
                  request,
                  accounts.find((account) => account.channelAccountId === request.channelAccountId),
                  anyOnline,
                );
                const note = status.note ?? request.message;
                return (
                  <tr key={request.id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-5 py-3 font-medium">{request.accountName}</td>
                    <td className="text-muted-foreground px-4 py-3 text-xs">
                      {request.from ? `Sales since ${DAY.format(new Date(request.from))}` : loopName(request.loop)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5">
                        {request.status === "Running" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                        {status.tone === "warning" ? <CircleAlert className="text-warning h-3.5 w-3.5" aria-hidden /> : null}
                        <Badge variant={BADGE[status.tone]}>{status.label}</Badge>
                      </span>
                      {note ? <p className="text-muted-foreground mt-1 text-xs">{note}</p> : null}
                    </td>
                    <td className="text-muted-foreground whitespace-nowrap px-4 py-3 text-xs tabular-nums">
                      {ago(request.requestedAt, now)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {request.status === "Queued" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={pending}
                          onClick={() => onRun(() => cancelScan(request.id!))}
                        >
                          Cancel
                        </Button>
                      ) : request.runId ? (
                        <Link
                          className="text-xs font-medium text-foreground underline underline-offset-4 hover:opacity-80"
                          href={`/imports/runs/${request.runId}`}
                        >
                          View log
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  );
}
