import { Card } from "@overhaul/ui";
import { PlatformMark } from "@/components/platform-badge";
import { platformSummary, type SyncOverview } from "@/features/sync/sync-model";

/** Compact capability summary of every marketplace this build supports. */
export function Marketplaces({ platforms }: { platforms: SyncOverview["platforms"] }) {
  if (!platforms || platforms.length === 0) {
    return null;
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Platform capabilities</h2>
        <span className="text-muted-foreground text-[11px]">{platforms.length} supported</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {platforms.map((platform) => {
          const summary = platformSummary(platform);
          return (
            <div
              key={platform.platform}
              className="bg-muted/35 border-border/70 inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
            >
              <PlatformMark platform={platform.platform} size="sm" />
              <div className="leading-tight">
                <p className="font-medium text-foreground">{platform.platform}</p>
                <p className={`text-[11px] ${summary.off ? "text-warning" : "text-muted-foreground"}`}>
                  {summary.off ?? `${summary.syncs} · ${summary.history}`}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
