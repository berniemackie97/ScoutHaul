#!/usr/bin/env node
/**
 * Gentle marketplace DOM & selector health probe using the local Ardia browser CLI.
 *
 * Verifies that each marketplace's live create/edit/selling pages still match the selectors and
 * embedded payloads used by `apps/extension` — without clicking, submitting, or hammering sites.
 *
 * Usage:
 *   node scripts/check-marketplace-health.mjs
 *   node scripts/check-marketplace-health.mjs --platform facebook
 *   node scripts/check-marketplace-health.mjs --platform ebay,poshmark,depop,facebook --json
 */
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const platformArg = (() => {
  const idx = args.indexOf("--platform");
  return idx >= 0 ? args[idx + 1] : null;
})();

const ALL_CHECKS = {
  facebook: {
    name: "Facebook Marketplace",
    url: "https://www.facebook.com/marketplace/create/item",
    sellingUrl: "https://www.facebook.com/marketplace/you/selling",
    probe: `() => {
      const hasLogin = !!document.querySelector('input[name="email"], input[name="pass"]');
      const hasChallenge = /checkpoint|two_step_verification/i.test(location.href);
      const findLabel = (text, tag) => [...document.querySelectorAll('label')].some(l =>
        (l.textContent || '').trim().toLowerCase().startsWith(text) && !!l.querySelector(tag));
      return {
        url: location.href.split('?')[0],
        signedOut: hasLogin,
        challenge: hasChallenge,
        checks: {
          photosInput: !!document.querySelector('input[type="file"][accept*="image"]'),
          titleField: findLabel('title', 'input'),
          priceField: findLabel('price', 'input'),
          descriptionField: findLabel('description', 'textarea'),
        }
      };
    }`,
    sellingProbe: `() => {
      const scripts = [...document.querySelectorAll('script[type="application/json"]')];
      const hasUser = scripts.some(s => (s.textContent || '').includes('CurrentUserInitialData'));
      const hasListingData = scripts.some(s => (s.textContent || '').includes('marketplace_listing_title'));
      return { hasUser, hasListingData };
    }`,
  },
  poshmark: {
    name: "Poshmark",
    url: "https://poshmark.com/create-listing",
    probe: `() => ({
      url: location.href.split('?')[0],
      signedOut: /\\/login/i.test(location.href),
      challenge: /captcha|challenge/i.test(location.href),
      checks: {
        photosInput: !!document.querySelector('#img-file-input'),
        titleField: !!document.querySelector('[data-vv-name="title"]'),
        descriptionField: !!document.querySelector('[data-vv-name="description"]'),
        priceField: !!document.querySelector('[data-vv-name="listingPrice"]'),
      }
    })`,
  },
  depop: {
    name: "Depop",
    url: "https://www.depop.com/products/create/",
    probe: `() => ({
      url: location.href.split('?')[0],
      signedOut: /\\/login/i.test(location.href),
      challenge: /cdn-cgi\\/challenge|captcha/i.test(location.href),
      checks: {
        photosInput: !!document.querySelector('#upload-input__input'),
        descriptionField: !!document.querySelector('#description'),
        priceField: !!document.querySelector('#priceAmount__input'),
      }
    })`,
  },
  ebay: {
    name: "eBay",
    url: "https://www.ebay.com/sh/lst/active",
    probe: `() => ({
      url: location.href.split('?')[0],
      signedOut: /signin\\.ebay\\./i.test(location.href),
      challenge: /splashui\\/(challenge|captcha)/i.test(location.href),
      checks: {
        sellerHubLoaded: /\\/sh\\/lst\\/active/i.test(location.href),
        hasEditOrItemLinks: !!document.querySelector('a[href*="ReviseItem"], a[href*="/itm/"]'),
      }
    })`,
  },
  vinted: {
    name: "Vinted",
    url: "https://www.vinted.com/items/new",
    probe: `() => ({
      url: location.href.split('?')[0],
      signedOut: /\\/member\\/(login|signup|register)/i.test(location.href),
      challenge: /captcha|datadome|challenge/i.test(location.href + ' ' + (document.body?.innerText || '').slice(0, 400)),
      checks: {
        photosInput: !!document.querySelector('[data-testid="add-photos-input"]'),
        titleField: !!document.querySelector('#title'),
        descriptionField: !!document.querySelector('#description'),
        priceField: !!document.querySelector('#price'),
      }
    })`,
  },
};

const selectedKeys = platformArg
  ? platformArg.split(",").map((k) => k.trim().toLowerCase()).filter((k) => k in ALL_CHECKS)
  : ["facebook", "poshmark", "depop", "ebay"];

if (selectedKeys.length === 0) {
  console.error(`Unknown platform(s). Available: ${Object.keys(ALL_CHECKS).join(", ")}`);
  process.exit(2);
}

const scriptLines = ["const results = {};"];
for (let i = 0; i < selectedKeys.length; i++) {
  const key = selectedKeys[i];
  const cfg = ALL_CHECKS[key];
  if (i > 0) {
    scriptLines.push("await new Promise(r => setTimeout(r, 2500 + Math.floor(Math.random() * 1500)));");
  }
  scriptLines.push(`results[${JSON.stringify(key)}] = await withTab(${JSON.stringify(cfg.url)}, async (p) => {`);
  scriptLines.push("  await new Promise(r => setTimeout(r, 3500));");
  scriptLines.push(`  return await p.evaluate(${cfg.probe});`);
  scriptLines.push("});");
  if (cfg.sellingUrl && cfg.sellingProbe) {
    scriptLines.push("await new Promise(r => setTimeout(r, 2200));");
    scriptLines.push(`results[${JSON.stringify(key)}].selling = await withTab(${JSON.stringify(cfg.sellingUrl)}, async (p) => {`);
    scriptLines.push("  await new Promise(r => setTimeout(r, 3500));");
    scriptLines.push(`  return await p.evaluate(${cfg.sellingProbe});`);
    scriptLines.push("});");
  }
}
scriptLines.push("return results;");

let raw;
try {
  raw = execFileSync("ardia", ["browse", "script", "--close", "-e", scriptLines.join("\n")], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  console.error("Failed to run ardia CLI. Make sure Ardia is running and `ardia` is on PATH.");
  console.error(err.stderr || err.message);
  process.exit(2);
}

// Strip Ardia's untrusted-content boundary markers to parse the JSON payload cleanly.
const cleaned = raw
  .replace(/<<<UNTRUSTED_PAGE_CONTENT[^>]*>>>[^\n]*\n?/g, "")
  .replace(/<<<END_UNTRUSTED_PAGE_CONTENT[^>]*>>>/g, "")
  .trim();
const parsed = JSON.parse(cleaned);

let driftCount = 0;
const report = {};
for (const key of selectedKeys) {
  const r = parsed[key];
  const cfg = ALL_CHECKS[key];
  let status = "OK";
  const missing = [];
  if (r.challenge) {
    status = "CHALLENGE";
  } else if (r.signedOut) {
    status = "SIGNED_OUT";
  } else {
    for (const [k, ok] of Object.entries(r.checks || {})) {
      if (!ok) missing.push(k);
    }
    if (r.selling && (!r.selling.hasUser || !r.selling.hasListingData)) {
      if (!r.selling.hasUser) missing.push("selling:CurrentUserInitialData");
      if (!r.selling.hasListingData) missing.push("selling:marketplace_listing_title");
    }
    if (missing.length > 0) {
      status = "DRIFT";
      driftCount++;
    }
  }
  report[key] = { name: cfg.name, status, url: r.url, missing, checks: r.checks, selling: r.selling ?? undefined };
}

if (asJson) {
  console.log(JSON.stringify({ checkedAt: new Date().toISOString(), driftCount, results: report }, null, 2));
} else {
  console.log(`Marketplace selector health check (${new Date().toISOString()})`);
  for (const entry of Object.values(report)) {
    const suffix = entry.missing.length > 0 ? ` — missing: ${entry.missing.join(", ")}` : "";
    console.log(`  [${entry.status}] ${entry.name} (${entry.url})${suffix}`);
  }
}

process.exit(driftCount > 0 ? 1 : 0);
