import { NextResponse } from "next/server";
import { getApiClient } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  const api = await getApiClient();
  const { data, response } = await api.GET("/api/inventory/evaluation/tasks");
  if (!response.ok || !data) {
    return NextResponse.json({ error: "Could not load execution status." }, { status: response.status || 500 });
  }

  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
