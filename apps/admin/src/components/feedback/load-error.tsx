"use client";

import { useRouter } from "next/navigation";
import { ErrorPanel } from "./error-panel";

/** A failed list or report fetch: the real error, plus a retry that re-runs the server page. */
export function LoadError({ title, message }: { title: string; message: string }) {
  const router = useRouter();
  return <ErrorPanel title={title} description={message} onRetry={() => router.refresh()} />;
}
