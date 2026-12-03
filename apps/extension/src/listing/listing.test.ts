// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { marketplaceOrigins } from "../adapters/origins";
import { ApiError, type AgentApi } from "../agent/api";
import { parseBridgeRequest, parsePanelRequest } from "../agent/messages";
import { assistsItem, governorItem } from "../agent/storage";
import { initialGovernorState } from "../agent/governor";
import type { ListingDraft, ListingTask } from "../agent/types";
import { ListingAssistant, panelView } from "./assistant";
import { fillForm } from "./fill";
import { addressFor, formFor, listingForms, ownsUrl, valuesFor } from "./forms";

const now = new Date("2026-12-03T15:00:00Z");
const id = "3f2b8c1e-0000-4000-8000-000000000001";
const draft: ListingDraft = { title: "Detroit jacket", description: "Worn in well.", price: 79.5, brand: "Carhartt", colors: ["Brown"], photoIds: ["p1"] };
const task: ListingTask = { id, channel: "Poshmark", action: "Post", status: "Approved", itemTitle: "Detroit jacket", price: 79.5 };
const posh = formFor("Poshmark")!;
const source = (file: string) => readFileSync(`${process.cwd()}/src/listing/${file}`, "utf8");

describe("the person submits, never the extension", () => {
  it("has no code that presses a button or submits a form", () => {
    for (const file of ["assistant.ts", "fill.ts", "forms.ts", "panel.ts"]) {
      expect(source(file)).not.toMatch(/\.click\(|\.submit\(|requestSubmit|MouseEvent|KeyboardEvent|PointerEvent|fetch\(/);
    }
  });

  it("fills a form without pressing anything on it", async () => {
    document.body.innerHTML = `<form><input id="t"><textarea id="d"></textarea><button type="submit">List</button></form>`;
    const pressed = vi.fn();
    document.querySelector("form")!.addEventListener("submit", pressed);
    document.querySelector("button")!.addEventListener("click", pressed);

    await fillForm({ fields: [{ key: "title", selector: "#t", value: "A" }, { key: "description", selector: "#d", value: "B" }], photos: null, replace: false, waitMs: 0 });

    expect(pressed).not.toHaveBeenCalled();
  });

  it("acts only on a real click", () => {
    expect(source("panel.ts")).toContain("event.isTrusted");
    expect(source("panel.ts")).toContain('mode: "closed"');
  });
});

describe("filling a form", () => {
  it("tells the page's own code, and reports what it could not fill", async () => {
    document.body.innerHTML = `<input id="t"><input id="p" readonly>`;
    const heard = vi.fn();
    document.querySelector("#t")!.addEventListener("input", heard);

    const report = await fillForm({
      fields: [
        { key: "title", selector: "#t", value: "A" },
        { key: "price", selector: "#p", value: "1" },
        { key: "description", selector: "#gone", value: "B" },
      ],
      photos: null,
      replace: false,
      waitMs: 0,
    });

    expect(heard).toHaveBeenCalledOnce();
    expect(report).toEqual({ filled: ["title"], left: ["price", "description"] });
  });

  it("keeps what the person typed when posting, and replaces it when updating", async () => {
    const request = { fields: [{ key: "title", selector: "#t", value: "Ours" }], photos: null, waitMs: 0 };
    document.body.innerHTML = `<input id="t" value="Theirs">`;
    expect((await fillForm({ ...request, replace: false })).left).toEqual(["title"]);
    expect(document.querySelector<HTMLInputElement>("#t")!.value).toBe("Theirs");

    await fillForm({ ...request, replace: true });
    expect(document.querySelector<HTMLInputElement>("#t")!.value).toBe("Ours");
  });

  it("leaves photos to the person when the form takes none", async () => {
    document.body.innerHTML = "";
    const report = await fillForm({ fields: [], photos: { selector: "#f", files: [{ name: "a.jpg", type: "image/jpeg", base64: "AA==" }] }, replace: false, waitMs: 0 });
    expect(report.left).toEqual(["photos"]);
  });
});

describe("the forms", () => {
  it("only reach marketplaces the manifest declares", () => {
    for (const form of listingForms) {
      expect(marketplaceOrigins).toEqual(expect.arrayContaining(form.origins));
      expect(ownsUrl(form, form.newUrl)).not.toBeNull();
    }
  });

  it.each(["http://poshmark.com/a", "https://poshmark.com.evil.test/a", "https://evilposhmark.com/a", "https://u:p@poshmark.com/a", "javascript:1", null])(
    "does not take %s for Poshmark",
    (address) => expect(ownsUrl(posh, address)).toBeNull(),
  );

  it("opens a listing only where it belongs", () => {
    expect(addressFor(posh, "Update", "abc", null)).toBe("https://poshmark.com/edit-listing/abc");
    expect(addressFor(posh, "Delist", null, "https://evil.test/listing")).toBeNull();
    expect(addressFor(formFor("Mercari")!, "Update", "m1", "https://www.mercari.com/us/item/m1/")).toBe("https://www.mercari.com/us/item/m1/");
  });

  it("never takes a form for a listing", () => {
    for (const form of listingForms) {
      expect(form.listingId(new URL(form.newUrl))).toBeNull();
    }
  });

  it("writes what each marketplace takes", () => {
    expect(valuesFor(posh, "Post", draft).price).toBe("80");
    expect(valuesFor(formFor("Depop")!, "Post", draft).description).toBe("Detroit jacket\n\nWorn in well.");
    expect(valuesFor(posh, "Update", draft)).toEqual({ price: "80" });
    expect(valuesFor(posh, "Delist", draft)).toEqual({});
  });
});

describe("messages", () => {
  it("takes a task only by its id", () => {
    expect(parseBridgeRequest({ type: "listing-start", taskId: id })).toEqual({ type: "listing-start", taskId: id });
    expect(parseBridgeRequest({ type: "listing-start", taskId: "../x" })).toBeNull();
    expect(parsePanelRequest({ type: "listing-done" })).toBeNull();
    expect(parsePanelRequest({ type: "disconnect" })).toBeNull();
  });
});

describe("the assistant", () => {
  const scripts = vi.fn();
  let api: AgentApi;
  let assistant: ListingAssistant;

  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.permissions, "contains").mockResolvedValue(true as never);
    scripts.mockImplementation(async (injection: { func: unknown }) => [{ result: injection.func === fillForm ? { filled: ["title"], left: ["price"] } : undefined }]);
    (fakeBrowser as unknown as { scripting: unknown }).scripting = { executeScript: scripts };
    api = {
      listingTasks: vi.fn(async () => [task]),
      openListingTask: vi.fn(async () => ({ task: { ...task, status: "Open" }, draft, externalListingId: null, listingUrl: null })),
      completeListingTask: vi.fn(async () => task),
      releaseListingTask: vi.fn(async () => task),
      listingPhoto: vi.fn(async () => ({ type: "image/jpeg", base64: "AA==" })),
    } as unknown as AgentApi;
    assistant = new ListingAssistant(api, () => now);
  });

  afterEach(() => {
    delete (fakeBrowser as unknown as { scripting?: unknown }).scripting;
  });

  const open = async () => {
    await assistant.start(id);
    return Number(Object.keys(await assistsItem.getValue())[0]);
  };

  it("opens the form in front, fills it once, and remembers the tab", async () => {
    const tabId = await open();
    await assistant.noticePage(tabId, "https://poshmark.com/create-listing");
    await assistant.noticePage(tabId, "https://poshmark.com/create-listing");

    expect((await fakeBrowser.tabs.get(tabId)).active).toBe(true);
    expect(scripts.mock.calls.filter(([injection]) => injection.func === fillForm)).toHaveLength(1);
    expect((await assistsItem.getValue())[tabId]?.report?.left).toEqual(["price"]);
  });

  it("puts nothing on a page that is not the marketplace's", async () => {
    const tabId = await open();
    scripts.mockClear();
    await assistant.noticePage(tabId, "https://evil.test/create-listing");
    expect(scripts).not.toHaveBeenCalled();
  });

  it("opens nothing while the marketplace is paused", async () => {
    await governorItem.setValue({ Poshmark: { ...initialGovernorState(), pausedUntil: now.getTime() + 60_000, pauseReason: "A security check." } });
    await expect(assistant.start(id)).rejects.toThrow("paused");
    expect(api.openListingTask).not.toHaveBeenCalled();
  });

  it("names the listing only when the person says this page is it", async () => {
    const listing = "https://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1?utm=1";
    await assistant.done(await open(), listing, false);
    expect(api.completeListingTask).toHaveBeenLastCalledWith(id, null);

    await assistant.done(await open(), listing, true);
    expect(api.completeListingTask).toHaveBeenLastCalledWith(id, "https://poshmark.com/listing/Jacket-6b104efdde4883e109eec9c1");
    expect(await assistsItem.getValue()).toEqual({});
  });

  it("keeps the task and says why when HaulScout refuses", async () => {
    vi.mocked(api.completeListingTask).mockRejectedValue(new ApiError(409, "conflict", "Recorded for another item."));
    const tabId = await open();
    await assistant.done(tabId, "https://poshmark.com/feed", false);

    expect((await assistsItem.getValue())[tabId]).toBeDefined();
    expect(scripts.mock.calls.at(-1)![0].args[0].error).toBe("Recorded for another item.");
  });

  it("puts the task back when the tab closes", async () => {
    await assistant.letGo(await open());
    expect(api.releaseListingTask).toHaveBeenCalledWith(id, null);
    expect(await assistsItem.getValue()).toEqual({});
  });

  it("offers every value to copy, and to name a listing only on one", () => {
    const assist = { task, draft, report: { filled: ["title"], left: ["price"] } };
    const form = panelView(posh, assist, new URL("https://poshmark.com/create-listing"), null);
    expect(form.fields.map((field) => field.label)).toEqual(["Title", "Description", "Price", "Brand", "Color"]);
    expect(form.onListing).toBe(false);
    expect(panelView(posh, assist, new URL("https://poshmark.com/listing/a-6b104efdde4883e109eec9c1"), null).onListing).toBe(true);
  });
});
