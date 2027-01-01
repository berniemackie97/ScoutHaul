import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, formatCurrency } from "@overhaul/ui";
import { getInventoryCost, inventoryStatusLabel, type InventoryItem } from "@/features/inventory/inventory-operations";
import { findStatusConflicts } from "@/features/inventory/status-conflicts";
import { getApiClient } from "@/lib/api";
import { getSession, storeUrlFrom } from "@/lib/session";
import { InventoryEditor } from "./inventory-editor";
import { PhotoManager, type ManagedPhoto } from "./photo-manager";
import { StatusControl } from "./status-control";
import { ListingGenerator } from "./listing-generator";
import { ChannelPresencePanel } from "./cross-list-panel";
import { RecordSaleCard } from "./record-sale-card";
import { DeleteInventoryCard } from "./delete-inventory-card";
import { StorefrontCard } from "./storefront-card";
import { StatusConflictNotice } from "./status-conflict-notice";
import { ItemFacts } from "./item-facts";
import { profileFor } from "@/features/inventory/item-profiles";
import { ListingDifferences } from "./listing-differences";
import { RecommendationCard } from "../evaluation/recommendation-card";
import type { ItemTab } from "./item-tabs";

export async function ItemFactsSection({ item }: { item: InventoryItem }) {
  const api = await getApiClient();
  const [{ data: channelListings }, { data: storeListing }, { data: itemSales }] = await Promise.all([
    api.GET("/api/inventory/{itemId}/channel-listings", { params: { path: { itemId: item.id! } } }),
    api.GET("/api/store/listings/by-item/{inventoryItemId}", { params: { path: { inventoryItemId: item.id! } } }),
    api.GET("/api/sales/by-item/{inventoryItemId}", { params: { path: { inventoryItemId: item.id! } } }),
  ]);
  const sale = (itemSales ?? []).find((entry) => entry.status !== "Cancelled");
  const statusConflicts = findStatusConflicts(item.status!, channelListings ?? []);
  return (
    <>
      <ItemFacts item={item} sale={sale} listings={channelListings ?? []} storeListing={storeListing} />
      <StatusConflictNotice conflicts={statusConflicts} />
    </>
  );
}

export async function ItemTabSection({
  item,
  tab,
  photos,
  prefill,
}: {
  item: InventoryItem;
  tab: ItemTab;
  photos: ManagedPhoto[];
  prefill?: { platform: string; price?: string; soldOn?: string };
}) {
  if (tab === "photos") {
    return (
      <div className="max-w-3xl">
        <PhotoManager id={item.id!} photos={photos} />
      </div>
    );
  }

  const api = await getApiClient();

  if (tab === "details") {
    const [{ data: referenceData }, { data: salesReference }, { data: itemSales }, { data: listingDifferences }] = await Promise.all([
      api.GET("/api/inventory/reference-data"),
      api.GET("/api/sales/reference-data", {}),
      api.GET("/api/sales/by-item/{inventoryItemId}", { params: { path: { inventoryItemId: item.id! } } }),
      api.GET("/api/inventory/{id}/listing-differences", { params: { path: { id: item.id! } } }),
    ]);
    if (!referenceData) throw new Error("Inventory reference data could not be loaded.");
    const sale = (itemSales ?? []).find((entry) => entry.status !== "Cancelled");
    const cost = getInventoryCost(item);
    return (
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <InventoryEditor item={item} referenceData={referenceData} />
        <aside className="space-y-6">
          {(listingDifferences?.length ?? 0) > 0 && (
            <Link
              href={`/inventory/${item.id}?tab=channels#listing-differences`}
              className="block rounded-lg border border-warning-border bg-warning-surface p-4 text-sm text-warning hover:bg-warning-surface"
            >
              <span className="block font-semibold">
                {listingDifferences!.length} {listingDifferences!.length === 1 ? "detail differs" : "details differ"} on linked listings
              </span>
              <span>Review before you list again.</span>
            </Link>
          )}
          <StatusControl item={item} sale={sale} profile={profileFor(referenceData.profiles, item.category)} />
          {!item.isSold && (
            <RecordSaleCard itemId={item.id!} cost={cost ?? 0} channels={salesReference?.channels ?? []} prefill={prefill} />
          )}
          {item.isBundle && (item.bundleComponents?.length ?? 0) > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Bundle components</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {item.bundleComponents!.map((component) => (
                  <div key={component.id} className="flex items-start justify-between gap-4 border-b pb-3 last:border-0 last:pb-0">
                    <div>
                      <Link href={`/inventory/${component.componentInventoryItemId}`} className="font-medium hover:underline">
                        {component.componentTitle}
                      </Link>
                      <p className="text-muted-foreground text-xs">{inventoryStatusLabel(component.componentStatus)}</p>
                    </div>
                    <span className="tabular-nums">{formatCurrency(component.costSnapshot)}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
          <DeleteInventoryCard id={item.id!} title={item.title ?? ""} />
        </aside>
      </div>
    );
  }

  const storeUrl = storeUrlFrom(await getSession());
  const [
    { data: channelAccounts },
    { data: channelListings },
    { data: storeListing },
    { data: listingDifferences },
    { data: channelCoverage },
    { data: itemRecommendations },
  ] = await Promise.all([
    api.GET("/api/channel-accounts", {}),
    api.GET("/api/inventory/{itemId}/channel-listings", { params: { path: { itemId: item.id! } } }),
    api.GET("/api/store/listings/by-item/{inventoryItemId}", { params: { path: { inventoryItemId: item.id! } } }),
    api.GET("/api/inventory/{id}/listing-differences", { params: { path: { id: item.id! } } }),
    api.GET("/api/channel-coverage/items/{itemId}", { params: { path: { itemId: item.id! } } }),
    api.GET("/api/inventory/evaluation/items/{itemId}", { params: { path: { itemId: item.id! } } }),
  ]);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-6 lg:col-span-2">
        <ListingDifferences itemId={item.id!} initial={listingDifferences ?? []} />
        {(itemRecommendations?.length ?? 0) > 0 && (
          <section className="space-y-3" aria-label="Vetted listing recommendations">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Vetted recommendations ({itemRecommendations!.length})</h2>
              <Link href="/inventory/evaluation" className="text-brand-600 text-xs font-medium hover:underline">
                Open Evaluate &amp; Reprice →
              </Link>
            </div>
            {itemRecommendations!.map((rec) => (
              <RecommendationCard key={rec.id} rec={rec} compact />
            ))}
          </section>
        )}
      </div>
      <ChannelPresencePanel
        itemId={item.id!}
        accounts={(channelAccounts ?? []).filter((account) => account.isActive)}
        listings={channelListings ?? []}
        coverage={channelCoverage}
      />
      <div className="space-y-6">
        <StorefrontCard itemId={item.id!} listing={storeListing} storeUrl={storeUrl} />
        <ListingGenerator item={item} />
      </div>
    </div>
  );
}
