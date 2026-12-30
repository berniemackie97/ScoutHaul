import Link from "next/link";
import type { components } from "@overhaul/api-client";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import { Card, formatCurrency } from "@overhaul/ui";
import { humanize, percentChange } from "@/features/reports/report-format";
import { When } from "@/components/when";
import { Delta, LegendKey, RowBar, Sparkline } from "./report-visuals";

type Report = components["schemas"]["BusinessReportDto"];
type Kpis = components["schemas"]["ReportKpiDto"];
type SaleRow = components["schemas"]["ReportSaleRowDto"];

const money = (value: number | null | undefined, digits = 0) => formatCurrency(value ?? 0, { maximumFractionDigits: digits });
const count = (value: number | null | undefined) => new Intl.NumberFormat("en-US").format(value ?? 0);

export function StatTile({
  label,
  value,
  change,
  trend,
  detail,
  points = false,
  upIsGood = true,
}: {
  label: string;
  value: string;
  change?: number | null;
  trend?: number[];
  detail?: string;
  points?: boolean;
  upIsGood?: boolean;
}) {
  return (
    <Card className="flex flex-col justify-between gap-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-muted-foreground text-sm">{label}</p>
          <p className="mt-2 font-sans text-3xl font-semibold tracking-tight tabular-nums">{value}</p>
        </div>
        {trend && <Sparkline values={trend} label={`${label} trend`} />}
      </div>
      {change !== undefined ? <Delta change={change} points={points} upIsGood={upIsGood} /> : null}
      {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
    </Card>
  );
}

export function ProfitAndLoss({ kpis, previous, expenses }: { kpis: Kpis; previous?: Kpis | null; expenses: components["schemas"]["ReportDimensionDto"][] }) {
  type Line = { label: string; key: keyof Kpis; cost?: boolean; total?: boolean; hideWhenZero?: boolean };
  const lines: Line[] = [
    { label: "Item sales", key: "itemSales" },
    { label: "Buyer-paid shipping", key: "buyerShipping" },
    { label: "Gross sales", key: "grossSales", total: true },
    { label: "Cost of goods", key: "costOfGoods", cost: true },
    { label: "Gross profit", key: "grossProfit", total: true },
    { label: "Platform fees", key: "platformFees", cost: true },
    { label: "Payment fees", key: "paymentFees", cost: true, hideWhenZero: true },
    { label: "Shipping labels", key: "shippingCosts", cost: true },
    { label: "Supplies & other", key: "suppliesAndOther", cost: true, hideWhenZero: true },
    { label: "Refunds & adjustments", key: "refundsAndAdjustments", cost: true, hideWhenZero: true },
    { label: "Net profit on sales", key: "realizedNetProfit", total: true },
    { label: "Operating expenses", key: "operatingExpenses", cost: true },
    { label: "Net income", key: "netIncomeAfterExpenses", total: true },
  ];
  const read = (source: Kpis | null | undefined, key: keyof Kpis) => Number(source?.[key] ?? 0);
  const overhead = expenses.filter((entry) => entry.name !== "InventoryPurchase" && (entry.amount ?? 0) > 0);

  return (
    <Card className="overflow-hidden">
      <div className="p-6 pb-3">
        <h2 className="font-semibold">Profit and loss</h2>
        <p className="text-muted-foreground text-sm">This period against the one before it.</p>
      </div>
      <table className="w-full text-sm">
        <thead className="text-muted-foreground border-y text-left text-xs uppercase tracking-wide">
          <tr>
            <th className="px-6 py-2 font-medium" />
            <th className="px-3 py-2 text-right font-medium">This period</th>
            <th className="px-3 py-2 text-right font-medium">Previous</th>
            <th className="px-6 py-2 text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {lines
            .filter((line) => !line.hideWhenZero || read(kpis, line.key) !== 0 || read(previous, line.key) !== 0)
            .map((line) => {
              const current = read(kpis, line.key);
              const prior = read(previous, line.key);
              const show = (value: number) => (line.cost && value > 0 ? `−${money(value, 2)}` : money(value, 2));
              return (
                <tr key={line.key} className={line.total ? "bg-muted/30 font-semibold" : ""}>
                  <td className={`px-6 py-2 ${line.total ? "" : "text-muted-foreground pl-9"}`}>{line.label}</td>
                  <td className={`px-3 py-2 text-right ${line.total && current < 0 ? "text-destructive" : ""}`}>{show(current)}</td>
                  <td className="text-muted-foreground px-3 py-2 text-right font-normal">{previous ? show(prior) : "—"}</td>
                  <td className="px-6 py-2 text-right font-normal">
                    {previous ? <ChangeCell change={percentChange(current, prior)} upIsGood={!line.cost} /> : "—"}
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
      <div className="text-muted-foreground space-y-1 border-t px-6 py-4 text-xs">
        <p className="flex justify-between">
          <span>Sales tax collected and owed (a liability, not income)</span>
          <span className="tabular-nums">{money(kpis.salesTaxOwed, 2)}</span>
        </p>
        <p className="flex justify-between">
          <span>Inventory bought (shows up later as cost of goods)</span>
          <span className="tabular-nums">{money(kpis.inventorySpend, 2)}</span>
        </p>
        {overhead.length > 0 && (
          <p className="pt-1">
            Overhead: {overhead.map((entry) => `${humanize(entry.name)} ${money(entry.amount)}`).join(" · ")}
          </p>
        )}
      </div>
    </Card>
  );
}

function ChangeCell({ change, upIsGood }: { change: number | null; upIsGood: boolean }) {
  if (change == null) return <span className="text-muted-foreground">—</span>;
  const good = Math.abs(change) < 0.05 ? null : change > 0 === upIsGood;
  return (
    <span className={good == null ? "text-muted-foreground" : good ? "text-[color:var(--viz-up)]" : "text-[color:var(--viz-down)]"}>
      {change > 0 ? "+" : change < 0 ? "−" : ""}
      {Math.abs(change).toFixed(1)}%
    </span>
  );
}

export function Channels({ platforms }: { platforms: components["schemas"]["ReportDimensionDto"][] }) {
  const max = Math.max(...platforms.map((platform) => platform.amount ?? 0), 0);
  return (
    <Card className="p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Channels</h2>
          <p className="text-muted-foreground text-sm">Sales on each marketplace, and how much of it you kept.</p>
        </div>
        <div className="flex gap-4">
          <LegendKey color="var(--viz-1)" label="Net profit" />
          <LegendKey color="var(--viz-context)" label="Gross sales" />
        </div>
      </div>
      {platforms.length === 0 ? (
        <p className="text-muted-foreground text-sm">No completed sales in this period.</p>
      ) : (
        <ul className="space-y-4">
          {platforms.map((platform) => {
            const gross = platform.amount ?? 0;
            const net = platform.secondaryAmount ?? 0;
            return (
              <li key={platform.name} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">
                    {platform.name}
                    <span className="text-muted-foreground ml-2 text-xs font-normal">
                      {count(platform.count)} sale{platform.count === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="whitespace-nowrap tabular-nums">
                    <span className="font-medium">{money(net)}</span>
                    <span className="text-muted-foreground"> of {money(gross)}</span>
                    <span className="text-muted-foreground ml-2 inline-block w-12 text-right text-xs">
                      {gross > 0 ? `${((net / gross) * 100).toFixed(0)}%` : "—"}
                    </span>
                  </span>
                </div>
                <RowBar ratio={max > 0 ? Math.max(0, net) / max : 0} color="var(--viz-1)" track={max > 0 ? gross / max : 0} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function Aging({ report }: { report: Report }) {
  const buckets = report.aging ?? [];
  const max = Math.max(...buckets.map((bucket) => bucket.cost ?? 0), 0);
  return (
    <Card className="p-6">
      <h3 className="font-semibold">Age of stock</h3>
      <p className="text-muted-foreground mb-5 text-sm">Cost tied up, by days since you bought it.</p>
      <ul className="space-y-3.5">
        {buckets.map((bucket) => (
          <li key={bucket.label} className="space-y-1.5">
            <div className="flex justify-between gap-3 text-sm">
              <span>
                {bucket.label}
                <span className="text-muted-foreground ml-2 text-xs">{count(bucket.count)} items</span>
              </span>
              <span className="font-medium tabular-nums">{money(bucket.cost)}</span>
            </div>
            <RowBar ratio={max > 0 ? (bucket.cost ?? 0) / max : 0} color="var(--viz-2)" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Stages({ report }: { report: Report }) {
  const stages = report.inventoryStatuses ?? [];
  const max = Math.max(...stages.map((stage) => stage.count ?? 0), 0);
  return (
    <Card className="p-6">
      <h3 className="font-semibold">Where stock is</h3>
      <p className="text-muted-foreground mb-5 text-sm">Items at each stage before sale.</p>
      {stages.length === 0 ? (
        <p className="text-muted-foreground text-sm">No unsold stock.</p>
      ) : (
        <ul className="space-y-3.5">
          {stages.map((stage) => (
            <li key={stage.name} className="space-y-1.5">
              <Link href={`/inventory?status=${stage.name}`} className="flex justify-between gap-3 text-sm hover:underline">
                <span>{humanize(stage.name)}</span>
                <span className="font-medium tabular-nums">{count(stage.count)}</span>
              </Link>
              <RowBar ratio={max > 0 ? (stage.count ?? 0) / max : 0} color="var(--viz-context)" />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DataQuality({ inventory }: { inventory: components["schemas"]["ReportInventorySnapshotDto"] }) {
  const checks = [
    { label: "Missing cost", value: inventory.missingCostCount, attention: "MissingCost", why: "Profit can't be known" },
    { label: "Missing expected price", value: inventory.missingValueCount, attention: "MissingValue", why: "Stock value is understated" },
    { label: "Missing storage location", value: inventory.missingLocationCount, attention: "MissingLocation", why: "Slower to pick and pack" },
    { label: "Missing photos", value: inventory.missingPhotoCount, attention: "MissingPhotos", why: "Can't be listed" },
  ];
  const clean = checks.every((check) => (check.value ?? 0) === 0);
  return (
    <Card className="p-6">
      <h3 className="font-semibold">Records to finish</h3>
      <p className="text-muted-foreground mb-4 text-sm">Gaps that make these numbers less exact.</p>
      {clean ? (
        <p className="inline-flex items-center gap-2 text-sm">
          <CheckCircle2 className="h-4 w-4 text-[color:var(--viz-up)]" aria-hidden /> Every item has what it needs.
        </p>
      ) : (
        <ul className="divide-y">
          {checks.map((check) => (
            <li key={check.attention}>
              <Link href={`/inventory?attention=${check.attention}`} className="hover:bg-muted/40 -mx-2 flex items-center justify-between gap-3 rounded-md px-2 py-2.5">
                <span>
                  <span className="block text-sm">{check.label}</span>
                  <span className="text-muted-foreground block text-xs">{check.why}</span>
                </span>
                <span className={`inline-flex items-center gap-1 text-sm font-semibold tabular-nums ${(check.value ?? 0) === 0 ? "text-muted-foreground" : ""}`}>
                  {count(check.value)}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function SalesTable({ title, rows, empty }: { title: string; rows: SaleRow[]; empty: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="p-6 pb-3">
        <h2 className="font-semibold">{title}</h2>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground px-6 pb-6 text-sm">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-muted-foreground border-y text-left text-xs uppercase tracking-wide">
              <tr>
                <th className="px-6 py-2 font-medium">Item</th>
                <th className="px-3 py-2 text-right font-medium">Sold for</th>
                <th className="px-3 py-2 text-right font-medium">Net</th>
                <th className="px-6 py-2 text-right font-medium">Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {rows.map((sale) => (
                <tr key={sale.saleId} className="hover:bg-muted/30">
                  <td className="max-w-[280px] px-6 py-2.5">
                    <Link href={sale.orderId ? `/orders/${sale.orderId}` : `/inventory/${sale.inventoryItemId}`} className="block truncate font-medium hover:underline">
                      {sale.title}
                    </Link>
                    <span className="text-muted-foreground text-xs">
                      {sale.platform} · <When value={sale.soldAt} />
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">{money(sale.soldPrice, 2)}</td>
                  <td className={`px-3 py-2.5 text-right font-semibold ${(sale.netProfit ?? 0) < 0 ? "text-destructive" : ""}`}>
                    {money(sale.netProfit, 2)}
                  </td>
                  <td className="text-muted-foreground px-6 py-2.5 text-right">{(sale.marginPercent ?? 0).toFixed(0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
