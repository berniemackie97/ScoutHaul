import Link from "next/link";
import { Boxes, DollarSign, PackageCheck, Plus, TrendingUp, X } from "lucide-react";
import type { components } from "@overhaul/api-client";
import { formatCurrency } from "@overhaul/ui";
import { ListSearch, PageHeader } from "@/components/list/list-search";
import { Pager } from "@/components/list/pager";
import { StatCard, StatRow } from "@/components/list/stat-card";
import { LoadError } from "@/components/feedback/load-error";
import { NativeSelect } from "@/components/native-select";
import {
  INVENTORY_STATUSES,
  LIFECYCLE_GROUP_VALUES,
  inventoryStatusLabel,
  type InventoryLifecycleGroup,
  type InventoryStatus,
} from "@/features/inventory/inventory-operations";
import { getApiAssetUrl, getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { refusal } from "@/lib/page-access";
import { InventoryTable, type InventoryTableRow } from "./inventory-table";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inventory" };

type InventoryAttention = components["schemas"]["InventoryAttention"];
const ATTENTION_LABELS: Record<InventoryAttention, string> = {
  Unlisted: "Not listed",
  Aged: "Held over 60 days",
  MissingPhotos: "Missing photos",
  MissingCost: "Missing cost",
  MissingValue: "Missing expected price",
  MissingLocation: "Missing storage location",
};

const TABS: Array<{ key: InventoryLifecycleGroup | "All"; label: string }> = [
  { key: "Active", label: "In stock" },
  { key: "Sold", label: "Sold" },
  { key: "Returned", label: "Returned" },
  { key: "Removed", label: "Removed" },
  { key: "All", label: "All" },
];

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const refused = await refusal("/inventory");
  if (refused) return refused;

  const query = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
  const search = one(query.q)?.trim() ?? "";
  const status = INVENTORY_STATUSES.includes(one(query.status) as InventoryStatus) ? (one(query.status) as InventoryStatus) : undefined;
  const attention = one(query.attention) && one(query.attention)! in ATTENTION_LABELS ? (one(query.attention) as InventoryAttention) : undefined;
  const requested = one(query.lifecycle);
  const tab: InventoryLifecycleGroup | "All" =
    requested === "All" || LIFECYCLE_GROUP_VALUES.includes(requested as InventoryLifecycleGroup)
      ? (requested as InventoryLifecycleGroup | "All")
      : status || attention
        ? "All"
        : "Active";
  const sort = one(query.sort) ?? "updatedAt";
  const desc = query.desc !== "false";
  const page = Math.max(1, Number(query.page) || 1);

  const api = await getApiClient();
  const { data, error } = await api.GET("/api/inventory/browse", {
    params: {
      query: {
        status,
        lifecycle: tab === "All" ? undefined : tab,
        includeArchived: false,
        search: search || undefined,
        attention,
        sort,
        desc,
        page,
        pageSize: 25,
      },
    },
  });

  const lifecycleParam = (key: InventoryLifecycleGroup | "All") => (key === "Active" && !status && !attention ? undefined : key);
  const href = (updates: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const merged = { q: search || undefined, status, attention, lifecycle: lifecycleParam(tab), ...updates };
    for (const [key, value] of Object.entries(merged)) if (value) params.set(key, value);
    const text = params.toString();
    return text ? `/inventory?${text}` : "/inventory";
  };
  const filtered = Boolean(search || status || attention);

  if (!data) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Control"
          title="Inventory"
          description="Every item from intake to sale. Select items to move them to a shelf, set their stage, or archive them."
        />
        <LoadError title="Inventory could not be loaded" message={errorMessage(error, "The inventory list did not come back. Try again.")} />
      </div>
    );
  }

  const factsById = new Map((data.facts ?? []).map((facts) => [facts.inventoryItemId, facts]));
  const rows: InventoryTableRow[] = (data.items ?? []).map((item) => ({
    ...item,
    thumbnailUrl: getApiAssetUrl(item.heroPhotoThumbnailUrl),
    facts: item.id ? factsById.get(item.id) : undefined,
  }));
  const summary = data.summary;
  const counts = new Map((data.lifecycleCounts ?? []).map((entry) => [entry.group, entry.count ?? 0]));
  const countFor = (key: InventoryLifecycleGroup | "All") =>
    key === "All" ? [...counts.values()].reduce((sum, value) => sum + value, 0) : (counts.get(key) ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Control"
        title="Inventory"
        description="Every item from intake to sale. Select items to move them to a shelf, set their stage, or archive them."
        action={
          <Link href="/inventory/add" className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2">
            <Plus className="h-4 w-4" /> Add inventory
          </Link>
        }
      />

      <StatRow columns={4}>
        <StatCard label="In stock" value={String(summary?.activeItems ?? 0)} detail="Unsold items matching this view" icon={Boxes} href="/inventory" />
        <StatCard label="Ready or listed" value={String(summary?.readyOrListed ?? 0)} detail="Can be sold today" icon={PackageCheck} href="/inventory?status=ReadyToList" />
        <StatCard label="Cost tied up" value={formatCurrency(summary?.capitalDeployed ?? 0)} detail="What these items cost you" icon={DollarSign} />
        <StatCard label="Expected value" value={formatCurrency(summary?.estimatedResaleValue ?? 0)} detail="At your expected prices" icon={TrendingUp} />
      </StatRow>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <nav className="flex flex-wrap gap-2" aria-label="Lifecycle">
          {TABS.map((entry) => (
            <Link
              key={entry.key}
              href={href({ lifecycle: lifecycleParam(entry.key), page: undefined })}
              aria-current={tab === entry.key ? "page" : undefined}
              className={`focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition focus-visible:outline-none focus-visible:ring-2 ${
                tab === entry.key ? "bg-foreground text-background border-foreground" : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {entry.label}
              <span className="tabular-nums opacity-70">{countFor(entry.key)}</span>
            </Link>
          ))}
        </nav>
        <div className="flex-1 lg:max-w-xl">
          <ListSearch defaultValue={search} placeholder="Search title, brand, SKU or location">
            {lifecycleParam(tab) && <input type="hidden" name="lifecycle" value={tab} />}
            {attention && <input type="hidden" name="attention" value={attention} />}
            <NativeSelect name="status" defaultValue={status ?? ""} aria-label="Stage" className="h-10">
              <option value="">Any stage</option>
              {INVENTORY_STATUSES.map((value) => (
                <option key={value} value={value}>{inventoryStatusLabel(value)}</option>
              ))}
            </NativeSelect>
          </ListSearch>
        </div>
      </div>

      {filtered && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {search && <FilterChip label={`“${search}”`} clear={href({ q: undefined, page: undefined })} />}
          {status && <FilterChip label={inventoryStatusLabel(status)} clear={href({ status: undefined, page: undefined })} />}
          {attention && <FilterChip label={ATTENTION_LABELS[attention]} clear={href({ attention: undefined, page: undefined })} />}
          <Link href="/inventory" className="text-brand-700 text-xs hover:underline">Clear all</Link>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="bg-muted/20 text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
          {filtered ? "Nothing matches these filters." : tab === "Active" ? "No items in stock yet. Add your first item to get started." : "Nothing here yet."}
        </div>
      ) : (
        <InventoryTable items={rows} sort={sort} desc={desc} />
      )}

      <Pager page={data.page ?? 1} pageCount={data.pageCount ?? 1} total={data.total ?? 0} noun="item" />
    </div>
  );
}

function FilterChip({ label, clear }: { label: string; clear: string }) {
  return (
    <span className="bg-muted inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium">
      {label}
      <Link href={clear} aria-label={`Remove ${label}`} className="hover:text-foreground text-muted-foreground">
        <X className="h-3 w-3" />
      </Link>
    </span>
  );
}
