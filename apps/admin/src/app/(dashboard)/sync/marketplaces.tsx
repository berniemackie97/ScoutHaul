import { Badge, Card } from "@overhaul/ui";
import { platformSummary, type SyncOverview } from "@/features/sync/sync-model";

/** What each marketplace this build can read actually syncs, so the answer is known before an account is connected. */
export function Marketplaces({ platforms }: { platforms: SyncOverview["platforms"] }) {
  if (!platforms || platforms.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="marketplaces-heading" className="space-y-2">
      <h2 id="marketplaces-heading" className="text-sm font-semibold">What each marketplace syncs</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {platforms.map((platform) => {
          const summary = platformSummary(platform);
          return (
            <Card key={platform.platform} className="p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{platform.platform}</span>
                <Badge variant={summary.off ? "warning" : "secondary"}>{summary.off ? "Paused" : summary.syncs}</Badge>
              </div>
              <p className="text-muted-foreground mt-1 text-xs">{summary.off ?? summary.history}</p>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
