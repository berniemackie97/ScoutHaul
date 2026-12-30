import { Card } from "@overhaul/ui";
import { ListEmpty, ListSearch, PageHeader } from "@/components/list/list-search";
import { Pager } from "@/components/list/pager";
import { getApiAssetUrl, getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { refusal } from "@/lib/page-access";
import { ApprovedListings } from "./approved-listings";
import { CoverageBoard } from "./coverage-board";

export const dynamic = "force-dynamic";
export const metadata = { title: "Where items are listed" };

const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Items on sale in one place and not another, with what to do about each. */
export default async function CoveragePage({ searchParams }: { searchParams: Promise<{ account?: string; q?: string; page?: string }> }) {
  const refused = await refusal("/channels/coverage");
  if (refused) return refused;

  const query = await searchParams;
  const account = query.account && guid.test(query.account) ? query.account : undefined;
  const search = query.q?.trim() || undefined;
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
  const api = await getApiClient();
  const [{ data: coverage, error }, { data: tasks }] = await Promise.all([
    api.GET("/api/channel-coverage", { params: { query: { accountId: account, search, page } } }),
    api.GET("/api/listing-tasks", {}),
  ]);

  const items = (coverage?.items ?? []).map((item) => ({ ...item, thumbnailUrl: getApiAssetUrl(item.thumbnailUrl) }));
  const total = coverage?.total ?? 0;
  const pageSize = coverage?.pageSize || 25;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Marketplaces"
        title="Where items are listed"
        description="On sale in one place and not another. Approve a posting and HaulScout Sync opens the marketplace's form filled in for you to submit; or say it is already there, or does not belong there."
      />
      {tasks && tasks.length > 0 ? <ApprovedListings tasks={tasks} /> : null}
      {coverage ? (
        <>
          <ListSearch defaultValue={search} placeholder="Search by title or brand">
            {account ? <input type="hidden" name="account" value={account} /> : null}
          </ListSearch>
          <CoverageBoard key={`${account ?? "all"}:${search ?? ""}:${page}`} accounts={coverage.accounts ?? []} items={items} accountId={account} search={search} />
          {total === 0 ? (
            <ListEmpty>
              {(coverage.accounts ?? []).length === 0 ? "No marketplace accounts yet. Add them in Channels." : search ? "No gaps match that search." : "No gaps. Everything on sale is listed everywhere you sell."}
            </ListEmpty>
          ) : (
            <Pager page={page} pageCount={Math.max(1, Math.ceil(total / pageSize))} total={total} noun="item" />
          )}
        </>
      ) : (
        <Card className="p-6 text-sm">{errorMessage(error, "Listings could not be loaded.")}</Card>
      )}
    </div>
  );
}
