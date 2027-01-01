import Link from "next/link";
import { ArrowRight, RefreshCw, Sparkles } from "lucide-react";
import { Button, Card } from "@overhaul/ui";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { refusal } from "@/lib/page-access";
import { ChannelManager } from "./channel-manager";

export const dynamic = "force-dynamic";
export const metadata = { title: "Channels" };

export default async function ChannelsPage() {
  const refused = await refusal("/channels");
  if (refused) return refused;

  const api = await getApiClient();
  const [{ data: accounts }, { data: reference }] = await Promise.all([
    api.GET("/api/channel-accounts", {}),
    api.GET("/api/sales/reference-data", {}),
  ]);

  const list = accounts ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Marketplaces"
        title="Channels"
        description="Manage connected selling accounts, default fee profiles, and cross-marketplace listing coverage."
        action={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/sync">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Sync &amp; automation
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/inventory/evaluation">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Evaluate &amp; reprice
              </Link>
            </Button>
          </>
        }
      />

      <Link href="/channels/coverage" className="group block">
        <Card className="hover:border-foreground/20 flex items-center justify-between gap-4 px-5 py-4 transition-colors">
          <div>
            <p className="text-sm font-semibold text-foreground">Cross-listing coverage</p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              Find items listed on one marketplace but missing from others—queue posts, link existing listings, or skip.
            </p>
          </div>
          <span className="text-muted-foreground group-hover:text-foreground inline-flex shrink-0 items-center gap-1 text-xs font-medium transition-colors">
            Open coverage
            <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </span>
        </Card>
      </Link>

      <ChannelManager accounts={list} channels={reference?.channels ?? []} />
    </div>
  );
}
