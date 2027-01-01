// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { marketplaceOrigins } from "../adapters/origins";
import { ApiError, type AgentApi } from "../agent/api";
import { parseBridgeRequest, parsePanelRequest } from "../agent/messages";
import { assistsItem, governorItem } from "../agent/storage";
import { initialGovernorState, maxAutoWritesPerHour, recordWrite } from "../agent/governor";
import type { ListingDraft, ListingTask } from "../agent/types";
import { ListingAssistant, panelView } from "./assistant";
import { fillForm, verifySubmit } from "./fill";
import { addressFor, formFor, listingForms, ownsUrl, valuesFor } from "./forms";

const now = new Date("2026-12-03T15:00:00Z");
const id = "3f2b8c1e-0000-4000-8000-000000000001";
const draft: ListingDraft = { title: "Detroit jacket", description: "Worn in well.", price: 79.5, brand: "Carhartt", colors: ["Brown"], photoIds: ["p1"] };
const task: ListingTask = { id, channel: "Poshmark", action: "Post", status: "Approved", executionMode: "Assisted", itemTitle: "Detroit jacket", price: 79.5 };
const posh = formFor("Poshmark")!;
const fb = formFor("Facebook Marketplace")!;
const source = (file: string) => readFileSync(`${process.cwd()}/src/listing/${file}`, "utf8");

describe("Assisted vs opt-in Auto execution boundaries", () => {
  it("never clicks or submits in Assisted mode", async () => {
    document.body.innerHTML = `<form><input id="t"><textarea id="d"></textarea><button type="submit">List</button></form>`;
    const pressed = vi.fn();
    document.querySelector("form")!.addEventListener("submit", pressed);
    document.querySelector("button")!.addEventListener("click", pressed);

    const report = await fillForm({
      fields: [{ key: "title", selector: "#t", value: "A" }, { key: "description", selector: "#d", value: "B" }],
      photos: null,
      replace: false,
      waitMs: 0,
      autoSubmit: false,
      actionButton: { labelPattern: "^List$" },
      paceMs: 0,
    });

    expect(pressed).not.toHaveBeenCalled();
    expect(report.submitted).toBe(false);
  });

  it("submits in opt-in Auto mode only when all fields fill and the button is enabled", async () => {
    document.body.innerHTML = `<form><input id="t"><textarea id="d"></textarea><button type="button">Update</button></form>`;
    const pressed = vi.fn();
    document.querySelector("button")!.addEventListener("click", pressed);

    const report = await fillForm({
      fields: [{ key: "title", selector: "#t", value: "Updated Title" }, { key: "description", selector: "#d", value: "Updated Desc" }],
      photos: null,
      replace: true,
      waitMs: 0,
      autoSubmit: true,
      actionButton: { labelPattern: "^Update$" },
      paceMs: 0,
    });

    expect(pressed).toHaveBeenCalledOnce();
    expect(report.submitted).toBe(true);
    expect(report.filled).toEqual(["title", "description"]);
  });

  it("falls back without submitting in Auto mode if a required field is missing", async () => {
    document.body.innerHTML = `<form><input id="t"><button type="button">Update</button></form>`;
    const pressed = vi.fn();
    document.querySelector("button")!.addEventListener("click", pressed);

    const report = await fillForm({
      fields: [{ key: "title", selector: "#t", value: "A" }, { key: "price", selector: "#missing", value: "25" }],
      photos: null,
      replace: true,
      waitMs: 0,
      autoSubmit: true,
      actionButton: { labelPattern: "^Update$" },
      paceMs: 0,
    });

    expect(pressed).not.toHaveBeenCalled();
    expect(report.submitted).toBe(false);
    expect(report.fallbackReason).toContain("price");
  });

  it("runs two-step delist confirmation in Auto mode", async () => {
    document.body.innerHTML = `<button id="del" type="button">Delete listing</button><button id="confirm" type="button">Confirm</button>`;
    const delClicked = vi.fn();
    const confirmClicked = vi.fn();
    document.querySelector("#del")!.addEventListener("click", delClicked);
    document.querySelector("#confirm")!.addEventListener("click", confirmClicked);

    const report = await fillForm({
      fields: [],
      photos: null,
      replace: false,
      waitMs: 0,
      autoSubmit: true,
      isDelist: true,
      actionButton: { labelPattern: "^Delete listing$", confirmPattern: "^Confirm$" },
      paceMs: 0,
    });

    expect(delClicked).toHaveBeenCalledOnce();
    expect(confirmClicked).toHaveBeenCalledOnce();
    expect(report.submitted).toBe(true);
  });

  it("acts only on a real click in the human panel", () => {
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
      paceMs: 0,
    });

    expect(heard).toHaveBeenCalledOnce();
    expect(report.filled).toEqual(["title"]);
    expect(report.left).toEqual(["price", "description"]);
  });

  it("syncs same-origin rich-text preview iframe alongside textarea (eBay description)", async () => {
    document.body.innerHTML = `<textarea name="description"></textarea><iframe id="se-rte-frame__summary"></iframe>`;
    const report = await fillForm({
      fields: [
        {
          key: "description",
          selector: 'textarea[name="description"]',
          iframeSelector: "#se-rte-frame__summary",
          value: "Updated vintage description.",
        },
      ],
      photos: null,
      replace: true,
      waitMs: 0,
      paceMs: 0,
    });

    expect(report.filled).toEqual(["description"]);
    expect(document.querySelector<HTMLTextAreaElement>('textarea[name="description"]')!.value).toBe("Updated vintage description.");
    const frame = document.querySelector<HTMLIFrameElement>("#se-rte-frame__summary")!;
    if (frame.contentDocument?.body) {
      expect(frame.contentDocument.body.textContent).toBe("Updated vintage description.");
    }
  });

  it("fills Facebook Marketplace label-wrapped React fields without brittle IDs", async () => {
    document.body.innerHTML = `
      <label><span>Title</span><input type="text" id="_r_random_1_"></label>
      <label><span>Price</span><input type="text" id="_r_random_2_"></label>
      <label><span>Description</span><textarea id="_r_random_3_"></textarea></label>
    `;

    const report = await fillForm({
      fields: [
        { key: "title", label: "Title", tag: "input", value: "Carhartt Jacket" },
        { key: "price", label: "Price", tag: "input", value: "75" },
        { key: "description", label: "Description", tag: "textarea", value: "Great condition." },
      ],
      photos: null,
      replace: true,
      waitMs: 0,
      paceMs: 0,
    });

    expect(report.filled).toEqual(["title", "price", "description"]);
    expect(document.querySelector<HTMLInputElement>("#_r_random_1_")!.value).toBe("Carhartt Jacket");
    expect(document.querySelector<HTMLInputElement>("#_r_random_2_")!.value).toBe("75");
    expect(document.querySelector<HTMLTextAreaElement>("#_r_random_3_")!.value).toBe("Great condition.");
  });

  it("keeps what the person typed when posting, and replaces it when updating", async () => {
    const request = { fields: [{ key: "title", selector: "#t", value: "Ours" }], photos: null, waitMs: 0, paceMs: 0 };
    document.body.innerHTML = `<input id="t" value="Theirs">`;
    expect((await fillForm({ ...request, replace: false })).left).toEqual(["title"]);
    expect(document.querySelector<HTMLInputElement>("#t")!.value).toBe("Theirs");

    await fillForm({ ...request, replace: true });
    expect(document.querySelector<HTMLInputElement>("#t")!.value).toBe("Ours");
  });

  it("leaves photos to the person when the form takes none", async () => {
    document.body.innerHTML = "";
    const report = await fillForm({ fields: [], photos: { selector: "#f", files: [{ name: "a.jpg", type: "image/jpeg", base64: "AA==" }] }, replace: false, waitMs: 0, paceMs: 0 });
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

  it("opens a listing only where it belongs, including Facebook Marketplace and eBay delist", () => {
    expect(addressFor(posh, "Update", "abc", null)).toBe("https://poshmark.com/edit-listing/abc");
    expect(addressFor(posh, "Delist", null, "https://evil.test/listing")).toBeNull();
    expect(addressFor(formFor("Mercari")!, "Update", "m1", "https://www.mercari.com/us/item/m1/")).toBe("https://www.mercari.com/us/item/m1/");
    expect(addressFor(fb, "Post", null, null)).toBe("https://www.facebook.com/marketplace/create/item");
    expect(addressFor(fb, "Update", "1098772659427733", null)).toBe("https://www.facebook.com/marketplace/edit/?listing_id=1098772659427733");
    expect(addressFor(fb, "Delist", "1098772659427733", null)).toBe("https://www.facebook.com/marketplace/item/1098772659427733/");
    expect(addressFor(formFor("eBay")!, "Delist", "377296454991", null)).toBe("https://www.ebay.com/sl/list?mode=EndItem&itemId=377296454991");
  });

  it("never takes a form for a listing", () => {
    for (const form of listingForms) {
      expect(form.listingId(new URL(form.newUrl))).toBeNull();
    }
  });

  it("writes only the changed fields on Update (price, title, description) and full fields on Post", () => {
    expect(valuesFor(posh, "Post", draft).price).toBe("80");
    expect(valuesFor(formFor("Depop")!, "Post", draft).description).toBe("Detroit jacket\n\nWorn in well.");
    expect(valuesFor(posh, "Update", draft)).toEqual({ price: "80" });
    expect(valuesFor(posh, "Update", { ...draft, changedFields: ["title", "description", "price"] })).toEqual({
      title: "Detroit jacket",
      description: "Worn in well.",
      price: "80",
    });
    expect(valuesFor(posh, "Update", { ...draft, changedFields: ["title"] })).toEqual({ title: "Detroit jacket" });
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
    scripts.mockImplementation(async (injection: { func: unknown }) => [{ result: injection.func === fillForm ? { filled: ["title"], left: ["price"], submitted: false } : undefined }]);
    (fakeBrowser as unknown as { scripting: unknown }).scripting = { executeScript: scripts };
    api = {
      listingTasks: vi.fn(async () => [task]),
      openListingTask: vi.fn(async () => ({ task: { ...task, status: "Open" }, draft, executionMode: "Assisted", externalListingId: null, listingUrl: null })),
      completeListingTask: vi.fn(async () => task),
      releaseListingTask: vi.fn(async () => task),
      listingPhoto: vi.fn(async () => ({ type: "image/jpeg", base64: "AA==" })),
    } as unknown as AgentApi;
    assistant = new ListingAssistant(api, () => now, async () => undefined);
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

  it("auto-completes an Auto-mode Update task when fillForm reports submitted", async () => {
    const autoTask: ListingTask = { ...task, action: "Update", executionMode: "Auto" };
    vi.mocked(api.listingTasks).mockResolvedValue([autoTask]);
    vi.mocked(api.openListingTask).mockResolvedValue({
      task: { ...autoTask, status: "Open" },
      draft: { ...draft, changedFields: ["price", "title"] },
      executionMode: "Auto",
      externalListingId: "6b104efdde4883e109eec9c1",
      listingUrl: null,
    });
    scripts.mockImplementation(async (injection: { func: unknown }) => [
      {
        result:
          injection.func === fillForm
            ? { filled: ["title", "price"], left: [], submitted: true }
            : injection.func === verifySubmit
              ? { ok: true, challengeDetected: false, errorText: null }
              : undefined,
      },
    ]);

    await assistant.start(id, { background: true });
    expect(api.completeListingTask).toHaveBeenCalledWith(id, null);
    expect(await assistsItem.getValue()).toEqual({});
  });

  it("does NOT falsely complete an Auto task if the marketplace shows a validation error after submit", async () => {
    const autoTask: ListingTask = { ...task, action: "Post", executionMode: "Auto" };
    vi.mocked(api.listingTasks).mockResolvedValue([autoTask]);
    vi.mocked(api.openListingTask).mockResolvedValue({
      task: { ...autoTask, status: "Open" },
      draft,
      executionMode: "Auto",
      externalListingId: null,
      listingUrl: null,
    });
    scripts.mockImplementation(async (injection: { func: unknown }) => [
      {
        result:
          injection.func === fillForm
            ? { filled: ["title", "price"], left: [], submitted: true }
            : injection.func === verifySubmit
              ? { ok: false, challengeDetected: false, errorText: "Category is required." }
              : undefined,
      },
    ]);

    await assistant.start(id, { background: true });
    expect(api.completeListingTask).not.toHaveBeenCalled();
    expect(Object.keys(await assistsItem.getValue())).toHaveLength(1);
  });

  it("respects the hourly safety cap for Auto-mode writes", async () => {
    const autoTask: ListingTask = { ...task, action: "Update", executionMode: "Auto" };
    vi.mocked(api.listingTasks).mockResolvedValue([autoTask]);
    let state = initialGovernorState();
    for (let i = 0; i < maxAutoWritesPerHour; i++) {
      state = recordWrite(state, now.getTime() - (maxAutoWritesPerHour - i) * 60_000);
    }
    await governorItem.setValue({ Poshmark: state });

    await expect(assistant.start(id)).rejects.toThrow("hourly safety limit");
    expect(api.openListingTask).not.toHaveBeenCalled();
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

  it("offers every value to copy, including title and description on Update, and rationale", () => {
    const assist = { task, draft, executionMode: "Assisted" as const, report: { filled: ["title"], left: ["price"] } };
    const form = panelView(posh, assist, new URL("https://poshmark.com/create-listing"), null);
    expect(form.fields.map((field) => field.label)).toEqual(["Title", "Description", "Price", "Brand", "Color"]);
    expect(form.onListing).toBe(false);

    const updatePanel = panelView(
      posh,
      {
        task: { ...task, action: "Update", rationale: "Listed 65d — drop 15% and refresh title." },
        draft: { ...draft, changedFields: ["title", "description", "price"] },
        executionMode: "Assisted",
        report: null,
      },
      new URL("https://poshmark.com/edit-listing/abc"),
      null,
    );
    expect(updatePanel.fields.map((field) => field.label)).toEqual(["Title", "Description", "Price"]);
    expect(updatePanel.note).toContain("Listed 65d");
  });
});
