import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Card } from "@overhaul/ui";
import { PageHeader } from "@/components/list/list-search";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";
import { BrowserList } from "./browser-list";
import { ConnectBrowser } from "./connect-browser";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Browsers" };

/** The browsers paired to sync, what each can see, and connecting another. */
export default async function BrowsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const refused = await refusal("/sync/browsers");
  if (refused) return refused;

  const query = await searchParams;
  const api = await getApiClient();
  const { data: overview, error } = await api.GET("/api/sync/overview", {});

  return (
    <div className="space-y-6">
      <Link href="/sync" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium transition-colors">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to Sync
      </Link>
      <PageHeader
        eyebrow="Sync"
        title="Browsers"
        description="Paired browsers sync only the marketplace accounts they are signed in to. Tokens rotate automatically and revoke immediately on disconnect."
      />

      <ConnectBrowser startOpen={query.connect === "1"} />

      {!overview ? (
        <Card className="p-6 text-sm">{errorMessage(error, "The browsers could not be loaded.")}</Card>
      ) : (
        <BrowserList agents={overview.agents ?? []} />
      )}
    </div>
  );
}
