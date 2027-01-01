import Link from "next/link";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { refusal } from "@/lib/page-access";
import { EvaluationBoard } from "./evaluation-board";

export const dynamic = "force-dynamic";
export const metadata = { title: "Evaluate & Reprice" };

export default async function InventoryEvaluationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const denied = await refusal("/inventory/evaluation");
  if (denied) return denied;

  const query = await searchParams;
  const rawAge = typeof query.minAgeDays === "string" ? Number(query.minAgeDays) : 0;
  const minAgeDays = Number.isFinite(rawAge) && rawAge >= 0 ? Math.floor(rawAge) : 0;

  const api = await getApiClient();
  const { data } = await api.GET("/api/inventory/evaluation", {
    params: { query: { minAgeDays, includeAll: false, maxItems: 100 } },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Marketplaces · Agentic Scaling"
        title="Evaluate & Reprice"
        description="Track aging inventory, spot cross-post gaps, and apply price, title, description, or delist updates across every marketplace — with zero AI API fees."
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/channels/coverage"
              className="bg-background hover:bg-muted inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium"
            >
              Listing coverage
            </Link>
            <Link
              href="/sync"
              className="bg-background hover:bg-muted inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium"
            >
              Sync &amp; automation
            </Link>
          </div>
        }
      />

      {data ? (
        <EvaluationBoard data={data} minAgeDays={minAgeDays} />
      ) : (
        <div className="border-destructive-border bg-destructive-surface text-destructive rounded-xl border p-6 text-sm">
          Could not load inventory evaluation right now.
        </div>
      )}
    </div>
  );
}
