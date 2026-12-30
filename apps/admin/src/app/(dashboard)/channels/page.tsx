import Link from "next/link";
import { Card } from "@overhaul/ui";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { ChannelManager } from "./channel-manager";
import { refusal } from "@/lib/page-access";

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
        description="The accounts your inventory can be tracked against. Your storefront is native; external marketplaces are recorded manually from reports, admin actions, and the listing helper while you work in your own browser."
      />

      <Link href="/channels/coverage" className="group block">
        <Card className="flex items-center justify-between gap-4 p-5 transition-colors group-hover:border-copper/50">
          <div>
            <p className="font-semibold">Where items are listed</p>
            <p className="text-muted-foreground mt-1 text-sm">On sale in one place and not another: post them, mark them already listed, or leave them out.</p>
          </div>
          <ArrowRight className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden />
        </Card>
      </Link>

      <ChannelManager accounts={list} channels={reference?.channels ?? []} />
    </div>
  );
}
