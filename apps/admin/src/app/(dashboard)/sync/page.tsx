import Link from "next/link";
import { History, MonitorSmartphone } from "lucide-react";
import { Button, Card } from "@overhaul/ui";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { refusal } from "@/lib/page-access";
import { SyncHub } from "./sync-hub";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sync" };

/**
 * Sync: browser connection health, marketplace schedules, listing execution modes, and scan issues.
 */
export default async function SyncPage() {
  const refused = await refusal("/sync");
  if (refused) return refused;

  const api = await getApiClient();
  const [{ data: overview, error }, { data: issueGroups }, { data: queues }, { data: cancellations }] = await Promise.all([
    api.GET("/api/sync/overview", {}),
    api.GET("/api/sync/issues", {}),
    api.GET("/api/imports/queues", {}),
    api.GET("/api/platform-orders/cancellations", {}),
  ]);

  const liveAgents = (overview?.agents ?? []).filter((agent) => !agent.revoked);
  const onlineCount = liveAgents.filter((agent) => agent.online).length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Marketplaces"
        title="Sync"
        description="Connect your selling browser, schedule sales & listing scans, and configure Assisted or Auto listing execution."
        action={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/sync/browsers">
                <span
                  aria-hidden
                  className={`h-2 w-2 rounded-full ${onlineCount > 0 ? "bg-emerald-500" : "bg-slate-300"}`}
                />
                <MonitorSmartphone className="h-3.5 w-3.5" aria-hidden />
                <span>Browsers</span>
                {liveAgents.length > 0 ? (
                  <span className="text-muted-foreground tabular-nums">({onlineCount}/{liveAgents.length})</span>
                ) : null}
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/imports">
                <History className="h-3.5 w-3.5" aria-hidden />
                Import history
              </Link>
            </Button>
          </>
        }
      />

      {!overview ? (
        <Card className="p-6 text-sm">{errorMessage(error, "Sync could not be loaded.")}</Card>
      ) : (
        <SyncHub
          overview={overview}
          issueGroups={issueGroups ?? []}
          unmatchedOrders={queues?.ordersToMatch ?? 0}
          unresolvedCancellations={(cancellations ?? []).length}
        />
      )}
    </div>
  );
}
