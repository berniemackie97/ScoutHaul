import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@overhaul/ui";
import { inventoryStatusLabel } from "@/features/inventory/inventory-operations";
import { getApiAssetUrl, getApiClient } from "@/lib/api";
import { type ManagedPhoto } from "./photo-manager";
import { refusal } from "@/lib/page-access";
import { ItemPhoto } from "@/components/item-photo";
import { When } from "@/components/when";
import { ItemTabs, readItemTab } from "./item-tabs";
import { FactsSkeleton, TabSkeleton } from "./item-skeletons";
import { ItemFactsSection, ItemTabSection } from "./item-sections";

export const dynamic = "force-dynamic";
export const metadata = { title: "Item" };

export default async function InventoryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const refused = await refusal("/inventory");
  if (refused) return refused;

  const { id } = await params;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const soldOnPlatform = one(query.soldOn);
  const prefill = soldOnPlatform
    ? { platform: soldOnPlatform, price: one(query.price), soldOn: one(query.soldAt) }
    : undefined;
  const api = await getApiClient();
  const { data: item } = await api.GET("/api/inventory/{id}", { params: { path: { id } } });
  const tab = readItemTab(one(query.tab));
  const inventoryItem = item;
  if (!inventoryItem?.id || !inventoryItem.status) notFound();

  const photos: ManagedPhoto[] = (inventoryItem.photos ?? []).flatMap((photo) => {
    const imageUrl = getApiAssetUrl(photo.thumbnailUrl);
    if (!photo.id || !photo.originalUrl || !imageUrl) return [];
    return [{ id: photo.id, imageUrl, apiUrl: photo.originalUrl, isHero: photo.isHero ?? false }];
  });
  const hero = photos.find((photo) => photo.isHero) ?? photos[0];

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <Link href="/inventory" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm">
          <ArrowLeft className="h-4 w-4" /> Inventory
        </Link>
        <div className="flex items-start gap-4">
          <ItemPhoto src={hero?.imageUrl} width={80} height={80} priority className="hidden rounded-lg border sm:inline-flex" />
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{inventoryStatusLabel(inventoryItem.status)}</Badge>
              {inventoryItem.isBundle && <Badge variant="info">Bundle</Badge>}
              {inventoryItem.category && <Badge variant="outline">{inventoryItem.category}</Badge>}
            </div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{inventoryItem.title}</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Added <When value={inventoryItem.createdAt} /> · updated <When value={inventoryItem.updatedAt} />
            </p>
          </div>
        </div>
      </header>

      <Suspense fallback={<FactsSkeleton />}>
        <ItemFactsSection item={inventoryItem} />
      </Suspense>

      <ItemTabs
        id={inventoryItem.id}
        active={tab}
        counts={{ photos: photos.length }}
      />

      <Suspense fallback={<TabSkeleton />}>
        <ItemTabSection item={inventoryItem} tab={tab} photos={photos} prefill={prefill} />
      </Suspense>
    </div>
  );
}
