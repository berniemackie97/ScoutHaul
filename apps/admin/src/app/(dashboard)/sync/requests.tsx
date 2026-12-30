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
    <section aria-labelledby="scans-heading" className="space-y-3">
      <h2 id="scans-heading" className="text-sm font-semibold">Scans you asked for</h2>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground border-b text-left text-xs uppercase tracking-wide">
            <tr>
              <th className="px-4 py-3 font-medium">Account</th>
              <th className="px-4 py-3 font-medium">Scan</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Asked</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {requests.map((request) => {
              const status = requestStatus(request, accounts.find((account) => account.channelAccountId === request.channelAccountId), anyOnline);
              const note = status.note ?? request.message;
              return (
                <tr key={request.id}>
                  <td className="px-4 py-3 font-medium">{request.accountName}</td>
                  <td className="text-muted-foreground px-4 py-3">
                    {request.from ? `Sales since ${DAY.format(new Date(request.from))}` : loopName(request.loop)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2">
                      {request.status === "Running" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                      {status.tone === "warning" ? <CircleAlert className="text-warning h-3.5 w-3.5" aria-hidden /> : null}
                      <Badge variant={BADGE[status.tone]}>{status.label}</Badge>
                    </span>
                    {note ? <p className="text-muted-foreground mt-1 text-xs">{note}</p> : null}
                  </td>
                  <td className="text-muted-foreground whitespace-nowrap px-4 py-3 text-xs">{ago(request.requestedAt, now)}</td>
                  <td className="px-4 py-3 text-right">
                    {request.status === "Queued" ? (
                      <Button variant="ghost" size="sm" disabled={pending} onClick={() => onRun(() => cancelScan(request.id!))}>
                        Cancel
                      </Button>
                    ) : request.runId ? (
                      <Link className="text-brand-600 text-xs underline" href={`/imports/runs/${request.runId}`}>Details</Link>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </section>
  );
}
