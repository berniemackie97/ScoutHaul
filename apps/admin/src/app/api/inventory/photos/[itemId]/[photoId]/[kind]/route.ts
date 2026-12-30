import { getApiAccessToken, getApiBaseUrl } from "@/lib/api";

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, { params }: { params: Promise<{ itemId: string; photoId: string; kind: string }> }) {
  const { itemId, photoId, kind } = await params;
  if (!guid.test(itemId) || !guid.test(photoId) || (kind !== "thumbnail" && kind !== "original")) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }

  const token = await getApiAccessToken();
  if (!token) return new Response(null, { status: 401, headers: { "Cache-Control": "private, no-store" } });

  const ifNoneMatch = request.headers.get("If-None-Match");
  const result = await fetch(`${getApiBaseUrl()}/api/inventory/${itemId}/photos/${photoId}/${kind}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(ifNoneMatch ? { "If-None-Match": ifNoneMatch } : {}),
    },
    cache: "no-store",
    signal: request.signal,
  });

  const etag = result.headers.get("ETag");
  const cacheControl = result.headers.get("Cache-Control") ?? "private, no-store";
  const validators = {
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
    ...(etag ? { ETag: etag } : {}),
  };

  if (result.status === 304) {
    return new Response(null, { status: 304, headers: validators });
  }
  if (!result.ok) {
    return new Response(null, { status: result.status, headers: validators });
  }

  return new Response(result.body, {
    headers: {
      ...validators,
      "Content-Type": result.headers.get("Content-Type") ?? "application/octet-stream",
    },
  });
}
