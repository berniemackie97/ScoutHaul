import type {
  ListingsSnapshot,
  MarketplaceAdapter,
  MarketplaceContext,
  PageKind,
  PageResponse,
  SalesScan,
  SalesWindow,
  Session,
} from "../types";
import { assertReadable, isChallengeUrl, isSignInUrl, readSellingListings, sessionFromHtml, siteChanged } from "./pages";

const origin = "https://www.facebook.com";
const sellingUrl = `${origin}/marketplace/you/selling`;

/**
 * Facebook Marketplace, read gently from the seller's own `/marketplace/you/selling` page.
 * Both account identity (`CurrentUserInitialData`) and active/sold listings are embedded in the page's
 * own Relay JSON scripts, so a listings snapshot takes a single page load with zero GraphQL scraping.
 */
export const facebookMarketplaceAdapter: MarketplaceAdapter = {
  platform: "Facebook Marketplace",
  origins: ["https://*.facebook.com/*"],
  home: origin,
  workerUrl: sellingUrl,
  signInUrl: `${origin}/login/`,
  checkUrl: sellingUrl,

  readable: (url: string) => /^https:\/\/([a-z0-9-]+\.)*facebook\.com(\/|$)/i.test(url),

  pageKind(url: string): PageKind {
    if (isChallengeUrl(url)) {
      return "challenge";
    }

    if (isSignInUrl(url)) {
      return "sign-in";
    }

    return /^https:\/\/www\.facebook\.com\/marketplace\/(you|create|edit)/i.test(url) ? "seller" : "other";
  },

  async detectSession(context: MarketplaceContext, shown?: PageResponse): Promise<Session> {
    const page = shown ?? (await context.page(sellingUrl));
    assertReadable(page, "selling");
    const session = sessionFromHtml(page.body);
    if (session) {
      return session;
    }

    // Fallback to Facebook's first-party c_user cookie if hydrated DOM stripped inline bootstrap scripts.
    const cUser = await context.cookie?.("c_user");
    if (cUser && /^\d+$/.test(cUser) && cUser !== "0") {
      return { signedIn: true, username: cUser, marketplaceUserId: cUser };
    }
    if (cUser === null) {
      return { signedIn: false, username: null, marketplaceUserId: null };
    }

    throw siteChanged("sign-in");
  },

  sessionFrom(page: PageResponse): Session | null {
    return sessionFromHtml(page.body);
  },

  async scanSales(context: MarketplaceContext, window: SalesWindow): Promise<SalesScan> {
    // Facebook Marketplace local/mixed sales are detected via `is_sold` on the listings snapshot;
    // there is no separate payout ledger to scrape.
    const now = context.now().toISOString();
    return {
      orders: [],
      cancelledOrderIds: [],
      issues: [],
      cursor: window.cursor ?? now,
      coversFrom: window.from?.toISOString() ?? now,
      coversTo: now,
    };
  },

  async snapshotListings(context: MarketplaceContext): Promise<ListingsSnapshot> {
    const page = await context.page(sellingUrl);
    assertReadable(page, "selling");
    const session = sessionFromHtml(page.body);
    if (session && !session.signedIn) {
      return { listings: [], issues: [], complete: false };
    }

    const listings = readSellingListings(page.body);
    // Complete is false because Facebook lazy-loads older listings on scroll; active/sold items in view are updated
    // without mistakenly ending older items scrolled below the fold.
    return { listings, issues: [], complete: false };
  },
};
