import Link from "next/link";
import { Card } from "@overhaul/ui";
import { ArrowRight, Radio, Store, Globe } from "lucide-react";
import { getApiClient } from "@/lib/api";
import { ChannelManager } from "./channel-manager";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";

export default async function ChannelsPage() {
  const refused = await refusal("/channels");
  if (refused) return refused;

  const api = await getApiClient();
  const [{ data: accounts }, { data: reference }] = await Promise.all([
    api.GET("/api/channel-accounts", {}),
    api.GET("/api/sales/reference-data", {}),
  ]);

  const list = accounts ?? [];
  const nativeCount = list.filter((account) => account.isNativelySynced && account.isActive).length;
  const externalCount = list.filter((account) => !account.isNativelySynced && account.isActive).length;

  const kpis = [
    { label: "Active channels", value: String(list.filter((a) => a.isActive).length), detail: "Connected and in use", icon: Radio },
    { label: "Native", value: String(nativeCount), detail: "Storefront — synced by the app", icon: Store },
    { label: "External", value: String(externalCount), detail: "Marketplaces — manually tracked", icon: Globe },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="text-muted-foreground text-sm">Commerce</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Channels</h1>
        <p className="text-muted-foreground mt-1 max-w-3xl text-sm">
          The accounts your inventory can be tracked against. Your storefront is native; external marketplaces are recorded manually from
          reports, admin actions, and the listing helper while you work in your own browser.
        </p>
      </header>

      <Link href="/channels/coverage" className="group block">
        <Card className="flex items-center justify-between gap-4 p-5 transition-colors group-hover:border-copper/50">
          <div>
            <p className="font-semibold">Where items are listed</p>
            <p className="text-muted-foreground mt-1 text-sm">On sale in one place and not another: post them, mark them already listed, or leave them out.</p>
          </div>
          <ArrowRight className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden />
        </Card>
      </Link>

      <div className="grid gap-4 sm:grid-cols-3">
        {kpis.map((kpi) => (
          <Card key={kpi.label} className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground text-sm">{kpi.label}</span>
              <kpi.icon className="text-muted-foreground h-4 w-4" aria-hidden />
            </div>
            <p className="mt-3 text-3xl font-semibold tabular-nums">{kpi.value}</p>
            <p className="text-muted-foreground mt-1 text-xs">{kpi.detail}</p>
          </Card>
        ))}
      </div>

      <ChannelManager accounts={list} channels={reference?.channels ?? []} />
    </div>
  );
}
