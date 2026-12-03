"use client";

import { useCallback, useEffect, useState } from "react";

/** What the HaulScout Sync extension in this browser says about itself, through its portal bridge. */
export interface ExtensionStatus {
  installed: boolean;
  paired: boolean;
  agentName: string | null;
  organizationName: string | null;
  version: string | null;
}

const absent: ExtensionStatus = { installed: false, paired: false, agentName: null, organizationName: null, version: null };

type TaskAnswer = { ok?: boolean; message?: string; error?: string };
type BridgeMessage = { source?: string; type?: string; taskId?: string; answer?: (Partial<ExtensionStatus> & TaskAnswer) | null };

const openTimeoutMs = 15_000;

/**
 * Talks to the extension installed in this browser, if there is one. The bridge answers three
 * questions only: is this browser connected, would it check in now, and would it open a listing
 * change already approved.
 */
export function useSyncExtension() {
  const [status, setStatus] = useState<ExtensionStatus>(absent);

  useEffect(() => {
    const onMessage = (event: MessageEvent<BridgeMessage>) => {
      if (event.source !== window || event.origin !== window.location.origin || event.data?.source !== "haulscout-sync") {
        return;
      }

      if (event.data.type === "hello") {
        window.postMessage({ source: "haulscout-portal", type: "status" }, window.location.origin);
      } else if (event.data.type === "status" && event.data.answer) {
        const answer = event.data.answer;
        setStatus({
          installed: true,
          paired: answer.paired ?? false,
          agentName: answer.agentName ?? null,
          organizationName: answer.organizationName ?? null,
          version: answer.version ?? null,
        });
      }
    };

    window.addEventListener("message", onMessage);
    // The bridge may have loaded before this page subscribed; ask directly as well.
    if (document.documentElement.dataset.haulscoutSync) {
      window.postMessage({ source: "haulscout-portal", type: "status" }, window.location.origin);
    }

    return () => window.removeEventListener("message", onMessage);
  }, []);

  const wake = useCallback(() => {
    window.postMessage({ source: "haulscout-portal", type: "wake" }, window.location.origin);
  }, []);

  const recheck = useCallback(() => {
    window.postMessage({ source: "haulscout-portal", type: "status" }, window.location.origin);
  }, []);

  const openListingTask = useCallback(
    (taskId: string) =>
      new Promise<{ ok: boolean; message: string }>((resolve) => {
        const finish = (outcome: { ok: boolean; message: string }) => {
          window.clearTimeout(timer);
          window.removeEventListener("message", onAnswer);
          resolve(outcome);
        };
        const onAnswer = (event: MessageEvent<BridgeMessage>) => {
          if (event.source !== window || event.origin !== window.location.origin) return;
          const data = event.data;
          if (data?.source !== "haulscout-sync" || data.type !== "listing-start" || data.taskId !== taskId) return;
          finish({ ok: data.answer?.ok === true, message: data.answer?.message ?? data.answer?.error ?? "HaulScout Sync could not open it." });
        };
        const timer = window.setTimeout(
          () => finish({ ok: false, message: "HaulScout Sync did not answer. Update it, or open the change from its window." }),
          openTimeoutMs,
        );
        window.addEventListener("message", onAnswer);
        window.postMessage({ source: "haulscout-portal", type: "listing-start", taskId }, window.location.origin);
      }),
    [],
  );

  return { status, wake, recheck, openListingTask };
}
