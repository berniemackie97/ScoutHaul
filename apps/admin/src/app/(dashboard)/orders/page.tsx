import Link from "next/link";
import { PackageCheck, Plus, ShoppingBag, Truck } from "lucide-react";
import { formatCurrency } from "@overhaul/ui";
import { ListSearch, PageHeader } from "@/components/list/list-search";
import { Pager } from "@/components/list/pager";
import { StatCard, StatRow } from "@/components/list/stat-card";
import { LoadError } from "@/components/feedback/load-error";
import { ORDER_STAGES } from "@/features/orders/order-stages";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { OrdersTable } from "./orders-table";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Orders" };


/**
 * Queues, not statuses. The operator's question is "what do I do next", and the answer is the stage
 * OrderWorkflow derived — the raw status enum never said whether an order was waiting on a person.
 * "Needs attention" leads because it is the one that costs money to ignore.
 */
const QUEUES = [{ key: "All", label: "All" }, ...ORDER_STAGES] as const;
type QueueKey = (typeof QUEUES)[number]["key"];

/** Switching queue keeps the search but drops the page — page 4 of a different queue is usually empty. */
function queueHref(queue: QueueKey, search: string) {
  const params = new URLSearchParams();
  if (queue !== "All") params.set("stage", queue);
  if (search) params.set("q", search);
  const query = params.toString();
  return query ? `/orders?${query}` : "/orders";
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const refused = await refusal("/orders");
  if (refused) return refused;

  const query = await searchParams;
  const stage = typeof query.stage === "string" ? query.stage : undefined;
  const search = typeof query.q === "string" ? query.q.trim() : "";
  const page = Math.max(1, Number(query.page) || 1);
  const active: QueueKey = QUEUES.some((queue) => queue.key === stage) ? (stage as QueueKey) : "All";

  // The queue counts and the revenue come back with the page and span the whole order book. This
  // used to fetch the newest 200 orders and bucket them in the browser, so every figure on the page
  // silently became a figure about the recent past once the book passed 200.
  const api = await getApiClient();
  const { data, error } = await api.GET("/api/orders/browse", {
    params: {
      query: {
        stage: active === "All" ? undefined : active,
        search: search || undefined,
        page,
        pageSize: 25,
      },
    },
  });

  if (!data) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Commerce"
          title="Orders"
          description="Every order from every channel. Work a queue, select several to step them forward together, or open one for its money and tracking."
        />
        <LoadError title="Orders could not be loaded" message={errorMessage(error, "The order book did not come back. Try again.")} />
      </div>
    );
  }

  const orders = data.items ?? [];
  const summary = data?.summary;
  const countFor = (queue: QueueKey) =>
    queue === "All"
      ? (summary?.totalOrders ?? 0)
      : (summary?.stages?.find((entry) => entry.stage === queue)?.count ?? 0);

  const busiestQueue = (["ToPack", "ToShip", "ReadyForPickup"] as const).reduce((best, queue) =>
    countFor(queue) > countFor(best) ? queue : best,
  );
  const revenue = summary?.capturedRevenue ?? 0;
  const openWork = summary?.openWork ?? 0;
  const needsAttention = summary?.needsAttention ?? 0;

  const kpis = [
    {
      label: "Work waiting",
      value: String(openWork),
      detail: "To pack, to ship, or ready for pickup — all orders",
      icon: Truck,
      href: `/orders?stage=${busiestQueue}`,
    },
    {
      label: "Needs attention",
      value: String(needsAttention),
      detail: "A return in flight or a payment problem — all orders",
      icon: ShoppingBag,
      href: "/orders?stage=NeedsAttention",
    },
    {
      label: "Captured revenue",
      value: formatCurrency(revenue),
      detail: "Every paid order, all time",
      icon: PackageCheck,
      href: undefined,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Commerce"
        title="Orders"
        description="Every order from every channel. Work a queue, select several to step them forward together, or open one for its money and tracking."
        action={
          <div className="flex shrink-0 flex-wrap gap-2">
            <Link
              href="/orders/new"
              className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <Plus className="h-4 w-4" /> Record sale
            </Link>
            <Link
              href="/orders/bundled"
              className="bg-card hover:bg-accent focus-visible:ring-ring inline-flex h-9 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              <Plus className="h-4 w-4" /> Bundled sale
            </Link>
          </div>
        }
      />

      <StatRow>
        {kpis.map((kpi) => (
          <StatCard
            key={kpi.label}
            label={kpi.label}
            value={kpi.value}
            detail={kpi.detail}
            icon={kpi.icon}
            href={kpi.href}
            tone={kpi.label === "Needs attention" && needsAttention > 0 ? "warning" : "default"}
          />
        ))}
      </StatRow>

      <div className="flex flex-wrap gap-2">
        {QUEUES.map((queue) => {
          const count = countFor(queue.key);
          if (count === 0 && queue.key !== active && queue.key !== "All") return null;
          return (
            <Link
              key={queue.key}
              href={queueHref(queue.key, search)}
              className={`focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition focus-visible:outline-none focus-visible:ring-2 ${
                active === queue.key
                  ? "bg-foreground text-background border-foreground"
                  : "text-muted-foreground hover:bg-muted"
              }`}
            >
              {queue.label}
              <span className="tabular-nums opacity-70">{count}</span>
            </Link>
          );
        })}
      </div>

      <ListSearch defaultValue={search} placeholder="Search item, order number, buyer, or tracking number">
        {active === "All" ? null : <input type="hidden" name="stage" value={active} />}
      </ListSearch>

      <OrdersTable
        orders={orders}
        emptyLabel={
          search
            ? "No reconciled orders match that search."
            : active === "All"
              ? "No orders yet."
              : `Nothing in “${QUEUES.find((queue) => queue.key === active)?.label}”.`
        }
      />

      {search && orders.length === 0 ? (
        <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm">
          <p className="text-muted-foreground">
            <strong className="text-foreground">{search}</strong> may still be waiting to be matched or settled as a cancellation.
          </p>
          <Link
            href="/imports/orders"
            className="text-foreground inline-flex items-center gap-1 text-xs font-semibold underline underline-offset-4 hover:opacity-80"
          >
            Open Imports → Orders →
          </Link>
        </div>
      ) : null}

      <Pager page={data?.page ?? 1} pageCount={data?.pageCount ?? 1} total={data?.total ?? 0} noun="order" />
    </div>
  );
}
