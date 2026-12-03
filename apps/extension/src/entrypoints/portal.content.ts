import { browser } from "wxt/browser";
import { defineContentScript } from "wxt/utils/define-content-script";
import type { BridgeRequest } from "../agent/messages";

/**
 * The bridge between the HaulScout portal and this extension. It runs only on the portal (the
 * build fixes its addresses), and passes on three questions: is this browser connected, would it
 * check in now, and would it open a listing change already approved.
 */
export default defineContentScript({
  // Replaced at build time with every address of this build's portal; see wxt.config.ts.
  matches: ["https://scout-haul-admin-ten.vercel.app/*"],
  runAt: "document_idle",
  main() {
    const post = (message: Record<string, unknown>) =>
      window.postMessage({ source: "haulscout-sync", ...message }, window.location.origin);

    window.addEventListener("message", (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }

      const data = event.data as { source?: unknown; type?: unknown; taskId?: unknown } | null;
      if (data?.source !== "haulscout-portal" || (data.type !== "status" && data.type !== "wake" && data.type !== "listing-start")) {
        return;
      }

      const taskId = typeof data.taskId === "string" ? data.taskId : "";
      const request: BridgeRequest = data.type === "listing-start" ? { type: data.type, taskId } : { type: data.type };
      void browser.runtime.sendMessage(request).then(
        (answer: unknown) => post({ type: data.type, taskId, answer }),
        () => post({ type: data.type, taskId, answer: null }),
      );
    });

    document.documentElement.dataset.haulscoutSync = browser.runtime.getManifest().version;
    post({ type: "hello", version: browser.runtime.getManifest().version });
  },
});
