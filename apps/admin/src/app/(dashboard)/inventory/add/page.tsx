import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getApiClient } from "@/lib/api";
import { AddInventory } from "./add-inventory";
import { refusal } from "@/lib/page-access";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add inventory" };

type Mode = "single" | "lot" | "bundle";
const MODES = new Set<Mode>(["single", "lot", "bundle"]);

export default async function AddInventoryPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const refused = await refusal("/inventory/add");
  if (refused) return refused;

  const { mode } = await searchParams;
  const initialMode = (MODES.has(mode as Mode) ? mode : "single") as Mode;

  const api = await getApiClient();
  const { data: referenceData } = await api.GET("/api/inventory/reference-data");
  if (!referenceData) throw new Error("Inventory reference data could not be loaded.");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/inventory" className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Inventory
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Add inventory</h1>
        <p className="text-muted-foreground mt-1 text-sm">One place to add a single item, record a purchase lot to itemize, or bundle existing items.</p>
      </div>
      <AddInventory referenceData={referenceData} initialMode={initialMode} />
    </div>
  );
}
