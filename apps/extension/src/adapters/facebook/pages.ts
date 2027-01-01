import type { IngestListing } from "../../agent/types";
import { AdapterError, type PageResponse, type Session } from "../types";

const origin = "https://www.facebook.com";

function parsePrice(raw: string | null | undefined): number | null {
  if (!raw) return null;
  if (/^\s*free\s*$/i.test(raw)) return 0;
  const match = raw.replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
  if (!match?.[1]) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function siteChanged(what: string): AdapterError {
  return new AdapterError("SiteChanged", `Facebook Marketplace's ${what} page looks different from what this build reads.`);
}

export function isChallengeUrl(url: string): boolean {
  return /\/(checkpoint|two_step_verification|security_check|captcha)/i.test(url);
}

export function isSignInUrl(url: string): boolean {
  return /\/(login|reg|r\.php|recover)(\/|\?|$)/i.test(url);
}

export function isChallengeBody(body: string): boolean {
  // Never false-positive on normal hydrated Facebook pages whose bundled JS mentions checkpoint/2FA identifiers.
  if (sessionFromHtml(body)?.signedIn === true || body.includes("marketplace_listing_title")) {
    return false;
  }

  return /Enter the characters you see|Please complete this security check|Confirm your identity/i.test(body);
}

export function isSignInBody(body: string): boolean {
  return /<input[^>]+name=["']email["'][^>]*>/i.test(body) && /<input[^>]+name=["']pass["'][^>]*>/i.test(body);
}

/** Verifies the loaded Facebook page is usable and not a login or security check. */
export function assertReadable(page: PageResponse, what: string): void {
  if (page.status === 0) {
    throw new AdapterError("Network", `Could not reach Facebook Marketplace (${what}).`);
  }

  if (page.status === 429) {
    throw new AdapterError("RateLimited", "Facebook Marketplace asked for a slower pace.");
  }

  if (page.status === 403 || isChallengeUrl(page.url) || isChallengeBody(page.body)) {
    throw new AdapterError("Challenge", "Facebook showed a security check.");
  }

  if (page.status === 401 || isSignInUrl(page.url) || isSignInBody(page.body)) {
    throw new AdapterError("SignedOut", "Sign in to Facebook in this browser.");
  }

  if (page.status >= 500) {
    throw new AdapterError("Network", `Facebook Marketplace returned ${page.status} while reading ${what}.`);
  }
}

function extractBalancedJson(source: string, openBraceIndex: number): string | null {
  if (source[openBraceIndex] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1);
      }
    }
  }
  return null;
}

/**
 * Reads the signed-in Facebook user from the page's embedded CurrentUserInitialData or Relay actor fields.
 * Handles nested objects inside CurrentUserInitialData and hydrated DOM fallback patterns.
 */
export function sessionFromHtml(body: string): Session | null {
  const marker = /"CurrentUserInitialData"\s*,\s*\[\s*\]\s*,\s*\{/.exec(body);
  if (marker) {
    const json = extractBalancedJson(body, marker.index + marker[0].length - 1);
    if (json) {
      try {
        const parsed = JSON.parse(json) as {
          ACCOUNT_ID?: string;
          USER_ID?: string;
          NAME?: string;
          SHORT_NAME?: string;
        };
        const userId = (parsed.USER_ID || parsed.ACCOUNT_ID || "").trim();
        if (!userId || userId === "0") {
          return { signedIn: false, username: null, marketplaceUserId: null };
        }

        const name = (parsed.NAME || parsed.SHORT_NAME || "").trim() || userId;
        return { signedIn: true, username: name, marketplaceUserId: userId };
      } catch {
        // Fall through to secondary markers below.
      }
    }
  }

  // Hydrated or alternate Facebook payloads often still carry USER_ID / ACCOUNT_ID / actorID.
  const idMatch = /"(?:USER_ID|ACCOUNT_ID|actorID)"\s*:\s*"(\d+)"/.exec(body);
  if (idMatch?.[1]) {
    if (idMatch[1] === "0") {
      return { signedIn: false, username: null, marketplaceUserId: null };
    }

    const nameMatch = /"(?:NAME|SHORT_NAME)"\s*:\s*"([^"\\]{1,120})"/.exec(body);
    const name = nameMatch?.[1]?.trim() || idMatch[1];
    return { signedIn: true, username: name, marketplaceUserId: idMatch[1] };
  }

  return null;
}

interface RelayListingNode {
  id?: string | number;
  marketplace_listing_title?: string;
  listing_price?: { formatted_amount?: string; amount?: string | number; amount_with_offset?: string | number };
  formatted_price?: { text?: string };
  is_sold?: boolean;
  is_live?: boolean;
  is_pending?: boolean;
  is_hidden?: boolean;
  is_draft?: boolean;
  creation_time?: number;
  primary_listing_photo?: { image?: { uri?: string }; uri?: string };
}

/**
 * Walks embedded `<script type="application/json">` Relay payloads on `/marketplace/you/selling`
 * and extracts every seller listing node without making any GraphQL or API request.
 */
export function readSellingListings(html: string): IngestListing[] {
  const found = new Map<string, IngestListing>();
  const scriptPattern = /<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptPattern)) {
    const raw = match[1];
    if (!raw || (!raw.includes("marketplace_listing_title") && !raw.includes("listing_price"))) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    walkRelay(parsed, found, 0);
  }

  return [...found.values()];
}

function walkRelay(node: unknown, found: Map<string, IngestListing>, depth: number): void {
  if (!node || typeof node !== "object" || depth > 28) {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      walkRelay(item, found, depth + 1);
    }
    return;
  }

  const candidate = node as RelayListingNode;
  if (typeof candidate.marketplace_listing_title === "string" && candidate.id !== undefined && candidate.id !== null) {
    const listing = toIngestListing(candidate);
    if (listing?.externalListingId && !found.has(listing.externalListingId)) {
      found.set(listing.externalListingId, listing);
    }
    return;
  }

  for (const value of Object.values(node as Record<string, unknown>)) {
    walkRelay(value, found, depth + 1);
  }
}

function toIngestListing(node: RelayListingNode): IngestListing | null {
  const id = String(node.id ?? "").trim();
  const title = node.marketplace_listing_title?.trim();
  if (!id || !/^\d+$/.test(id) || !title) {
    return null;
  }

  const priceText = node.listing_price?.formatted_amount
    ?? node.formatted_price?.text
    ?? (node.listing_price?.amount !== undefined ? String(node.listing_price.amount) : null);
  const price = parsePrice(priceText);
  if (price === null || price < 0) {
    return null;
  }

  const status = node.is_sold
    ? "Sold"
    : node.is_draft
      ? "Draft"
      : node.is_live === false || node.is_hidden
        ? "Ended"
        : "Active";

  const photo = node.primary_listing_photo?.image?.uri ?? node.primary_listing_photo?.uri ?? null;
  return {
    externalListingId: id,
    title,
    price,
    quantity: status === "Active" ? 1 : 0,
    status,
    url: `${origin}/marketplace/item/${id}/`,
    primaryImageUrl: photo,
    photoUrls: photo ? [photo] : undefined,
    listedAt: typeof node.creation_time === "number" && node.creation_time > 0
      ? new Date(node.creation_time * 1000).toISOString()
      : null,
  };
}
