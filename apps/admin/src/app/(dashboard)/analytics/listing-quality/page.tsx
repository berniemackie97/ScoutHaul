import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Camera,
  FileSpreadsheet,
  MousePointerClick,
  Tags,
} from "lucide-react";
import { Badge, Card } from "@overhaul/ui";
import { PageHeader } from "@/components/list/list-search";
import { StatCard, StatRow } from "@/components/list/stat-card";
import { LoadError } from "@/components/feedback/load-error";
import {
  actionBoard,
  asQualitySnapshot,
  average,
  categoryRollups,
  latestByListing,
  type CategoryRollup,
} from "@/features/reports/listing-quality";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Listing quality" };

const number = (value: number | null | undefined, digits = 0) =>
  new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value ?? 0);

const percent = (value: number | null | undefined) =>
  value == null ? "—" : `${(value * 100).toFixed(2)}%`;

const dateLabel = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(value),
      )
    : "—";

export default async function ListingQualityPage() {
  const refused = await refusal("/analytics/listing-quality");
  if (refused) return refused;

  const api = await getApiClient();
  const { data, error } = await api.GET("/api/platform-listings/quality-snapshots", {
    params: { query: { take: 500 } },
  });

  if (!data) {
    return (
      <div className="space-y-6">
        <Link href="/analytics" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
          <ArrowLeft className="h-4 w-4" /> Reports
        </Link>
        <PageHeader eyebrow="Intelligence" title="eBay listing quality" />
        <LoadError
          title="Listing quality could not be loaded"
          message={errorMessage(error, "The quality snapshots did not come back. Try again.")}
        />
      </div>
    );
  }

  const snapshots = data.flatMap((row) => {
    const snapshot = asQualitySnapshot(row);
    return snapshot ? [snapshot] : [];
  });
  const latest = latestByListing(snapshots);
  const categories = categoryRollups(latest);
  const actionRows = actionBoard(latest);

  const total = latest.length;
  const matched = latest.filter((row) => row.platformListingId).length;
  const totalImpressions = latest.reduce((sum, row) => sum + (row.dailyImpressions ?? 0), 0);
  const averageCtr = average(latest.map((row) => row.clickThroughRate));
  const photoGaps = latest.filter((row) => (row.photoCount ?? 0) > 0 && (row.photoCount ?? 0) < 8).length;
  const specificsGaps = latest.filter((row) => Boolean(row.recommendedItemSpecificsToAdd)).length;
  const latestReportDate = latest[0]?.reportGeneratedAt;

  return (
    <div className="space-y-6">
      <Link
        href="/analytics"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
      >
        <ArrowLeft className="h-4 w-4" /> Reports
      </Link>
      <PageHeader
        eyebrow="Intelligence"
        title="eBay listing quality"
        description="Latest imported Listing Quality workbook metrics. Use this to identify high-impression listings with weak CTR, missing photos, item-specific gaps, and promotion gaps."
        action={
          <Link
            href="/imports"
            className="hover:bg-muted inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium"
          >
            <FileSpreadsheet className="h-4 w-4" /> Import report
          </Link>
        }
      />

      {total === 0 ? (
        <Card className="p-8 text-center">
          <h2 className="text-lg font-semibold">No listing quality data yet</h2>
          <p className="text-muted-foreground mx-auto mt-2 max-w-xl text-sm">
            Import the eBay Listing Quality workbook from the Imports page. The workbook should be
            the `.xlsx` file from Seller Hub → Performance → Listing Quality Report.
          </p>
          <Link
            href="/imports"
            className="bg-primary text-primary-foreground hover:bg-primary/90 mt-5 inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium shadow-sm transition-colors"
          >
            Go to imports
          </Link>
        </Card>
      ) : (
        <>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline">Latest report {dateLabel(latestReportDate)}</Badge>
            <span>{matched} of {total} matched to imported eBay listings</span>
          </div>

          <StatRow columns={4}>
            <StatCard label="Listings tracked" value={number(total)} detail={`${matched} matched by eBay item ID`} icon={Tags} />
            <StatCard label="Daily impressions" value={number(totalImpressions)} detail="Across latest listing snapshots" icon={BarChart3} />
            <StatCard label="Average CTR" value={percent(averageCtr)} detail="Clicks divided by impressions" icon={MousePointerClick} />
            <StatCard label="Fix opportunities" value={number(photoGaps + specificsGaps)} detail={`${photoGaps} photo · ${specificsGaps} item-specific`} icon={Camera} />
          </StatRow>

          <Card className="p-6">
            <div className="mb-5">
              <h2 className="font-semibold">Category performance</h2>
              <p className="text-muted-foreground text-sm">
                Rollup from the latest quality snapshot per listing. Bars show relative daily
                impressions.
              </p>
            </div>
            <div className="space-y-3">
              {categories.map((category) => (
                <CategoryRow key={category.category} category={category} max={categories[0]?.impressions ?? 1} />
              ))}
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b p-6">
              <h2 className="font-semibold">Action board</h2>
              <p className="text-muted-foreground text-sm">
                Prioritized rows: high impressions, low CTR, missing photos, missing item specifics,
                and unpromoted listings.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-muted-foreground text-left text-xs uppercase tracking-wide">
                  <tr>
                    <th className="px-4 py-3">Listing</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Impr.</th>
                    <th className="px-4 py-3 text-right">CTR</th>
                    <th className="px-4 py-3 text-right">Conv.</th>
                    <th className="px-4 py-3 text-right">Photos</th>
                    <th className="px-4 py-3">Gaps</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {actionRows.map((row) => (
                    <tr key={`${row.externalListingId}-${row.reportGeneratedAt}`}>
                      <td className="max-w-xl px-4 py-3">
                        <div className="flex items-start gap-2">
                          <Link
                            href={`https://www.ebay.com/itm/${row.externalListingId}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-medium hover:underline"
                          >
                            {row.title}
                          </Link>
                          <ArrowUpRight className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0" />
                        </div>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {row.externalListingId} · {row.listingCondition ?? "Unknown condition"}
                        </p>
                      </td>
                      <td className="text-muted-foreground px-4 py-3">{row.categoryName ?? "Uncategorized"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{number(row.dailyImpressions)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{percent(row.clickThroughRate)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{percent(row.salesConversionRate)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{row.photoCount ?? "—"}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {(row.photoCount ?? 0) > 0 && (row.photoCount ?? 0) < 8 && <Badge variant="outline">photos</Badge>}
                          {row.recommendedItemSpecificsToAdd && <Badge variant="outline">specifics</Badge>}
                          {row.promotedListings === false && <Badge variant="outline">not promoted</Badge>}
                          {row.bestOffer === false && <Badge variant="outline">no offer</Badge>}
                          {!row.recommendedItemSpecificsToAdd && !((row.photoCount ?? 0) > 0 && (row.photoCount ?? 0) < 8) && row.promotedListings !== false && row.bestOffer !== false && (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function CategoryRow({ category, max }: { category: CategoryRollup; max: number }) {
  const width = Math.max(4, Math.round((category.impressions / Math.max(1, max)) * 100));
  return (
    <div className="rounded-lg border p-4">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
        <div>
          <h3 className="font-medium">{category.category}</h3>
          <p className="text-muted-foreground text-xs">
            {category.count} listings · {number(category.impressions)} daily impressions
          </p>
        </div>
        <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
          <span>CTR {percent(category.averageCtr)}</span>
          <span>Conv. {percent(category.averageConversion)}</span>
          <span>{category.photoGaps} photo gaps</span>
          <span>{category.specificsGaps} specifics gaps</span>
        </div>
      </div>
      <div className="bg-muted mt-3 h-2 overflow-hidden rounded-full">
        <div className="bg-primary h-full rounded-full" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}
