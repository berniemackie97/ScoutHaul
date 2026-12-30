import Link from "next/link";
import { CalendarRange, CheckCircle2, Download, PackageSearch } from "lucide-react";
import { Card, formatCurrency } from "@overhaul/ui";
import {
  RANGE_PRESETS,
  isRangePreset,
  moneyBreakdown,
  percentChange,
  reportDay,
  type RangePreset,
} from "@/features/reports/report-format";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { refusal } from "@/lib/page-access";
import { BreakdownBar, Delta, LegendKey } from "./report-visuals";
import { TrendChart } from "./trend-chart";
import { Aging, Channels, DataQuality, ProfitAndLoss, SalesTable, Stages, StatTile } from "./report-sections";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reports" };

const money = (value: number | null | undefined, digits = 0) => formatCurrency(value ?? 0, { maximumFractionDigits: digits });
const count = (value: number | null | undefined) => new Intl.NumberFormat("en-US").format(value ?? 0);
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** A calendar day as sent, never shifted by the server's own zone. */
function dayLabel(day: string | undefined, withYear = true) {
  if (!day) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: withYear ? "numeric" : undefined, timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** "Pacific Daylight Time" rather than "America/Los_Angeles". */
function zoneName(zone: string | null | undefined) {
  if (!zone) return "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "long" }).formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value ?? zone;
  } catch {
    return zone;
  }
}

function shiftDay(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const refused = await refusal("/analytics");
  if (refused) return refused;

  const query = await searchParams;
  const custom = isDay(query.from) && isDay(query.to);
  const preset: RangePreset | undefined = isRangePreset(query.preset) ? query.preset : custom ? undefined : "90d";
  const api = await getApiClient();
  const { data: report } = await api.GET("/api/reports/overview", {
    params: { query: preset ? { preset } : { from: query.from as string, to: query.to as string } },
  });

  if (!report?.kpis || !report.inventory) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Reports</h1>
        <div className="border-destructive-border bg-destructive-surface text-destructive rounded-xl border p-6 text-sm">
          The report could not be produced. Check the dates (a range can be up to two years) and try again.
        </div>
      </div>
    );
  }

  const kpis = report.kpis;
  const previous = report.previousKpis;
  const from = reportDay(report.from)!;
  const to = reportDay(report.to)!;
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const { segments, loss } = moneyBreakdown(kpis);
  const series = report.series ?? [];
  const margin = kpis.netMarginPercent ?? 0;
  const marginChange = previous && (previous.grossSales ?? 0) > 0 ? margin - (previous.netMarginPercent ?? 0) : null;
  const exportQuery = new URLSearchParams({ from, to }).toString();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Intelligence"
        title="Reports"
        description="What you sold, what it cost, and what you kept."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/analytics/listing-quality" className="bg-background hover:bg-muted focus-visible:ring-ring inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2">
              <PackageSearch className="h-4 w-4" aria-hidden /> Listing quality
            </Link>
            <a href={`/api/reports/export?${exportQuery}`} download className="bg-background hover:bg-muted focus-visible:ring-ring inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2">
              <Download className="h-4 w-4" aria-hidden /> Export CSV
            </a>
          </div>
        }
      />

      {/* One filter row scopes everything below it. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <nav className="bg-muted/60 inline-flex rounded-lg p-1" aria-label="Report range">
            {RANGE_PRESETS.map((option) => (
              <Link
                key={option.key}
                href={`/analytics?preset=${option.key}`}
                title={option.title}
                aria-current={preset === option.key ? "page" : undefined}
                className={`focus-visible:ring-ring rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 ${
                  preset === option.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </Link>
            ))}
          </nav>
          <p className="text-muted-foreground text-sm">
            <span className="text-foreground font-medium tabular-nums">
              {dayLabel(from, false)} – {dayLabel(to)}
            </span>{" "}
            · compared with {dayLabel(shiftDay(from, -days), false)} – {dayLabel(shiftDay(from, -1))}
          </p>
        </div>
        <form className="flex flex-wrap items-center gap-2" action="/analytics">
          <input type="date" name="from" defaultValue={from} aria-label="From" className="bg-background focus-visible:ring-ring h-9 rounded-md border px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2" />
          <span className="text-muted-foreground text-sm">to</span>
          <input type="date" name="to" defaultValue={to} aria-label="Through" className="bg-background focus-visible:ring-ring h-9 rounded-md border px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2" />
          <button type="submit" className="hover:bg-muted focus-visible:ring-ring inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2">
            <CalendarRange className="h-4 w-4" aria-hidden /> Apply
          </button>
        </form>
      </div>

      <Card className="grid gap-8 p-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
        <div>
          <p className="text-muted-foreground text-sm">Net profit</p>
          <p className={`mt-2 font-sans text-5xl font-semibold tracking-tight tabular-nums ${(kpis.realizedNetProfit ?? 0) < 0 ? "text-destructive" : ""}`}>
            {money(kpis.realizedNetProfit)}
          </p>
          <Delta change={percentChange(kpis.realizedNetProfit, previous?.realizedNetProfit)} className="mt-2" />
          <p className="text-muted-foreground mt-4 max-w-sm text-sm leading-relaxed">
            Kept <span className="text-foreground font-medium">{margin.toFixed(1)}%</span> of{" "}
            <span className="text-foreground font-medium">{money(kpis.grossSales)}</span> in sales across {count(kpis.salesCount)} sale
            {kpis.salesCount === 1 ? "" : "s"}
            {(kpis.returnedSalesCount ?? 0) > 0 ? `, after ${count(kpis.returnedSalesCount)} returned or refunded` : ""}.
          </p>
          {(kpis.operatingExpenses ?? 0) > 0 && (
            <p className="text-muted-foreground mt-2 text-sm">
              After {money(kpis.operatingExpenses)} of overhead:{" "}
              <span className="text-foreground font-medium">{money(kpis.netIncomeAfterExpenses)}</span> net income.
            </p>
          )}
        </div>
        <div>
          <p className="mb-4 text-sm font-medium">Where every sales dollar went</p>
          <BreakdownBar segments={segments} total={segments.reduce((sum, segment) => sum + segment.value, 0)} />
          {loss > 0 && (
            <p className="text-destructive mt-3 text-sm">Costs were {money(loss)} more than sales brought in.</p>
          )}
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Gross sales"
          value={money(kpis.grossSales)}
          change={percentChange(kpis.grossSales, previous?.grossSales)}
          trend={series.map((point) => point.grossSales ?? 0)}
        />
        <StatTile
          label="Sales"
          value={count(kpis.salesCount)}
          change={percentChange(kpis.salesCount, previous?.salesCount)}
          trend={series.map((point) => point.salesCount ?? 0)}
        />
        <StatTile label="Average sale" value={money(kpis.averageSaleValue, 2)} change={percentChange(kpis.averageSaleValue, previous?.averageSaleValue)} />
        <StatTile label="Net margin" value={`${margin.toFixed(1)}%`} change={marginChange} points />
      </div>

      <Card className="p-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold">Sales and profit over time</h2>
            <p className="text-muted-foreground text-sm">By {report.granularity}, in {zoneName(report.timeZone)}.</p>
          </div>
          <div className="flex gap-4">
            <LegendKey color="var(--viz-1)" label="Net profit" line />
            <LegendKey color="var(--viz-context)" label="Gross sales" line />
          </div>
        </div>
        <TrendChart series={series} />
        <details className="mt-4">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs">Show as a table</summary>
          <div className="mt-3 max-h-80 overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-muted-foreground sticky top-0 text-left text-xs uppercase tracking-wide">
                <tr>
                  <th className="px-3 py-2 font-medium">Period</th>
                  <th className="px-3 py-2 text-right font-medium">Sales</th>
                  <th className="px-3 py-2 text-right font-medium">Gross sales</th>
                  <th className="px-3 py-2 text-right font-medium">Net profit</th>
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {series.map((point) => (
                  <tr key={point.label}>
                    <td className="px-3 py-1.5">{point.label}</td>
                    <td className="px-3 py-1.5 text-right">{point.salesCount}</td>
                    <td className="px-3 py-1.5 text-right">{money(point.grossSales, 2)}</td>
                    <td className="px-3 py-1.5 text-right">{money(point.netProfit, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <ProfitAndLoss kpis={kpis} previous={previous} expenses={report.expenseCategories ?? []} />
        <Channels platforms={report.platforms ?? []} />
      </div>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Inventory on hand</h2>
          <p className="text-muted-foreground text-sm">Everything not yet sold, as of now — not limited to the dates above.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Items" value={count(report.inventory.itemCount)} detail={`${count(report.inventory.unlistedCount)} not listed yet`} />
          <StatTile label="Cost tied up" value={money(report.inventory.cost)} detail="What you paid for it" />
          <StatTile label="Expected value" value={money(report.inventory.estimatedValue)} detail="At your estimated prices" />
          <StatTile
            label="Projected spread"
            value={money((report.inventory.estimatedValue ?? 0) - (report.inventory.cost ?? 0))}
            detail="Expected value less cost, before fees"
          />
        </div>
        <div className="grid gap-6 xl:grid-cols-3">
          <Aging report={report} />
          <Stages report={report} />
          <DataQuality inventory={report.inventory} />
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <SalesTable title="Most profitable sales" rows={report.topSales ?? []} empty="No completed sales in this period." />
        <SalesTable
          title="Sales that lost money"
          rows={report.losingSales ?? []}
          empty={
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[color:var(--viz-up)]" aria-hidden /> No sale lost money in this period.
            </span>
          }
        />
      </div>

      <details className="bg-muted/20 text-muted-foreground rounded-xl border p-4 text-xs leading-relaxed">
        <summary className="text-foreground cursor-pointer font-medium">How these figures are counted</summary>
        <p className="mt-2">
          Gross sales are item prices plus the shipping buyers paid, for sales that were not cancelled, returned or fully refunded.
          Cost of goods is each sold item&apos;s recorded cost. Net profit is gross sales less cost of goods, fees, shipping labels,
          supplies and refunds. Operating expenses are recorded overhead, excluding inventory purchases. Sales tax you collected is a
          liability you owe, never income. Days are counted in {zoneName(report.timeZone)}.
        </p>
      </details>
    </div>
  );
}
