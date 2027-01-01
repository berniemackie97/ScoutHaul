import { describe, expect, it } from "vitest";
import { memoryInMap } from "../../test/memory";
import { AdapterError, type MarketplaceContext, type PageResponse } from "../types";
import { facebookMarketplaceAdapter } from "./index";
import { readSellingListings, sessionFromHtml } from "./pages";

const sellingHtml = `<!doctype html><html><body>
<script type="application/json">{"require":[["CurrentUserInitialData",[],{"ACCOUNT_ID":"100071164664187","USER_ID":"100071164664187","NAME":"Bernie Lorente","SHORT_NAME":"Bernie"},270]]}</script>
<script type="application/json">{"data":{"viewer":{"marketplace_listings":{"edges":[
  {"node":{"id":"1481874610543691","marketplace_listing_title":"Santa Cruz Lion God Drop Down Longboard","listing_price":{"formatted_amount":"$80"},"is_sold":true,"is_live":true,"is_hidden":false,"is_draft":false,"creation_time":1793910664,"primary_listing_photo":{"image":{"uri":"https://scontent-mia3-3.xx.fbcdn.net/v/longboard.jpg"}}}},
  {"node":{"id":"1098772659427733","marketplace_listing_title":"Hot Kiss Womens Crop Top","listing_price":{"formatted_amount":"$5"},"is_sold":false,"is_live":true,"is_hidden":false,"is_draft":false,"creation_time":1790973151,"primary_listing_photo":{"image":{"uri":"https://scontent-mia3-3.xx.fbcdn.net/v/top.webp"}}}}
]}}}}</script>
</body></html>`;

function pageOf(body: string, url = "https://www.facebook.com/marketplace/you/selling", status = 200): PageResponse {
  return { status, url, contentType: "text/html", body };
}

function ctx(page: PageResponse): MarketplaceContext {
  return {
    page: async () => page,
    request: async () => {
      throw new Error("Facebook adapter should not issue direct API requests");
    },
    memory: memoryInMap(),
    now: () => new Date("2027-01-01T14:00:00Z"),
  };
}

describe("Facebook Marketplace adapter", () => {
  it("reads session identity directly from embedded CurrentUserInitialData", () => {
    expect(sessionFromHtml(sellingHtml)).toEqual({
      signedIn: true,
      username: "Bernie Lorente",
      marketplaceUserId: "100071164664187",
    });

    const signedOutHtml = `<script type="application/json">{"require":[["CurrentUserInitialData",[],{"USER_ID":"0","NAME":""},270]]}</script>`;
    expect(sessionFromHtml(signedOutHtml)).toEqual({ signedIn: false, username: null, marketplaceUserId: null });

    const nestedHtml = `<script type="application/json">{"require":[["CurrentUserInitialData",[],{"ACCOUNT_ID":"100071164664187","USER_ID":"100071164664187","EXTRA":{"nested":true},"NAME":"Bernie Lorente"},270]]}</script>`;
    expect(sessionFromHtml(nestedHtml)).toEqual({
      signedIn: true,
      username: "Bernie Lorente",
      marketplaceUserId: "100071164664187",
    });
  });

  it("falls back to Facebook c_user cookie when hydrated DOM lacks CurrentUserInitialData", async () => {
    const context: MarketplaceContext = {
      ...ctx(pageOf("<html><body><div id='mount_0_0'></div></body></html>")),
      cookie: async (name) => (name === "c_user" ? "100071164664187" : null),
    };
    await expect(facebookMarketplaceAdapter.detectSession(context)).resolves.toEqual({
      signedIn: true,
      username: "100071164664187",
      marketplaceUserId: "100071164664187",
    });
  });

  it("extracts active and sold listings from embedded Relay JSON with zero GraphQL requests", async () => {
    const listings = readSellingListings(sellingHtml);
    expect(listings).toHaveLength(2);
    expect(listings[0]).toMatchObject({
      externalListingId: "1481874610543691",
      title: "Santa Cruz Lion God Drop Down Longboard",
      price: 80,
      status: "Sold",
      quantity: 0,
      url: "https://www.facebook.com/marketplace/item/1481874610543691/",
    });
    expect(listings[1]).toMatchObject({
      externalListingId: "1098772659427733",
      title: "Hot Kiss Womens Crop Top",
      price: 5,
      status: "Active",
      quantity: 1,
      primaryImageUrl: "https://scontent-mia3-3.xx.fbcdn.net/v/top.webp",
    });

    const snapshot = await facebookMarketplaceAdapter.snapshotListings(ctx(pageOf(sellingHtml)), {
      signedIn: true,
      username: "Bernie Lorente",
      marketplaceUserId: "100071164664187",
    });
    expect(snapshot.listings).toHaveLength(2);
    expect(snapshot.complete).toBe(false);
  });

  it("detects Facebook security checkpoints and login pages cleanly", async () => {
    expect(facebookMarketplaceAdapter.pageKind("https://www.facebook.com/checkpoint/123")).toBe("challenge");
    expect(facebookMarketplaceAdapter.pageKind("https://www.facebook.com/login/")).toBe("sign-in");
    expect(facebookMarketplaceAdapter.pageKind("https://www.facebook.com/marketplace/you/selling")).toBe("seller");

    await expect(
      facebookMarketplaceAdapter.detectSession(ctx(pageOf("<html>checkpoint</html>", "https://www.facebook.com/checkpoint/"))),
    ).rejects.toMatchObject({ kind: "Challenge" } satisfies Partial<AdapterError>);

    await expect(
      facebookMarketplaceAdapter.detectSession(ctx(pageOf('<input name="email"><input name="pass">', "https://www.facebook.com/login/"))),
    ).rejects.toMatchObject({ kind: "SignedOut" } satisfies Partial<AdapterError>);

    // Bundled React JS on a normal signed-in page contains strings like checkpoint_title / two_step_verification.
    const normalWithJsTokens = `${sellingHtml}<script>var s="checkpoint_title two_step_verification";</script>`;
    await expect(
      facebookMarketplaceAdapter.detectSession(ctx(pageOf(normalWithJsTokens))),
    ).resolves.toEqual({
      signedIn: true,
      username: "Bernie Lorente",
      marketplaceUserId: "100071164664187",
    });
  });
});
