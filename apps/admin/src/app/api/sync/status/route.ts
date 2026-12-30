import { NextResponse } from "next/server";
import { getApiClient } from "@/lib/api";
import { errorMessage } from "@/lib/api-error";

/** Live scan and request status for the Sync page, so it can patch local state instead of refreshing the RSC tree. */
export async function GET() {
  const api = await getApiClient();
  const { data, error, response } = await api.GET("/api/sync/overview", {});
  if (!data) {
    return NextResponse.json({ detail: errorMessage(error, "Sync status could not be loaded.") }, { status: response.status || 502 });
  }
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
