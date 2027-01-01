import { defineConfig } from "wxt";
import { marketplaceOrigins } from "./src/adapters/origins";

/**
 * Where this build talks to. A development build (`pnpm dev`) points at the API and portal running
 * locally; every other build at production. Either can be overridden when building — the API for a
 * staging server, the portal with every address it is reached at, comma-separated:
 * `WXT_API_ORIGIN=https://… WXT_PORTAL_ORIGINS=https://a…,https://b… pnpm build`.
 *
 * The bridge runs only on the portal addresses listed, and a portal opened at any other would never
 * wake the extension — its scans would sit queued until the next heartbeat. The portal is served
 * from its Vercel address; when it gets a custom domain, that is added here beside it.
 */
function origins(mode: string) {
  const development = mode === "development";
  const portals = process.env.WXT_PORTAL_ORIGINS ?? process.env.WXT_PORTAL_ORIGIN;
  return {
    api: process.env.WXT_API_ORIGIN ?? (development ? "http://localhost:5080" : "https://scouthaul-production.up.railway.app"),
    portals: portals
      ? portals.split(",").map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean)
      : development
        ? ["http://localhost:3001"]
        : ["https://scout-haul-admin-ten.vercel.app"],
  };
}

export default defineConfig({
  srcDir: "src",
  // Manifest V3 in every browser, Firefox included, so there is one extension to reason about.
  manifestVersion: 3,
  modules: ["@wxt-dev/module-react"],
  vite: ({ mode }) => ({
    define: {
      __API_ORIGIN__: JSON.stringify(origins(mode).api),
      __PORTAL_ORIGINS__: JSON.stringify(origins(mode).portals),
    },
  }),
  manifest: ({ mode, browser }) => ({
    name: "HaulScout Sync",
    description: "Keeps HaulScout in step with your marketplace accounts, from the browser you already sell in.",
    permissions: ["storage", "alarms", "scripting", "cookies"],
    host_permissions: [`${origins(mode).api}/*`],
    optional_host_permissions: marketplaceOrigins,
    action: { default_title: "HaulScout Sync" },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "sync@overhaultrading.com",
              // Declaring what data leaves the browser (below) arrived in Firefox 142; running a
              // function in the page's own world, which the adapters use, in 128.
              strict_min_version: "142.0",
              // Self-distributed unlisted builds check this manifest for automatic updates.
              ...(mode !== "development"
                ? {
                    update_url:
                      process.env.WXT_FIREFOX_UPDATE_URL ??
                      "https://berniemackie97.github.io/ScoutHaul/updates.json",
                  }
                : {}),
              // What leaves the browser: the seller's own orders — buyer names and addresses, and money.
              data_collection_permissions: {
                required: ["personallyIdentifyingInfo", "financialAndPaymentInfo"],
              },
            },
          },
        }
      : {}),
  }),
  hooks: {
    // The portal bridge runs only on this build's portal, never on any other site.
    "entrypoints:resolved": (wxt, entrypoints) => {
      for (const entrypoint of entrypoints) {
        if (entrypoint.type === "content-script" && entrypoint.name === "portal") {
          entrypoint.options.matches = origins(wxt.config.mode).portals.map((origin) => `${origin}/*`);
        }
      }
    },
  },
});
