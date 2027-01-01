import type { ListingAction, ListingDraft } from "../agent/types";

export type FieldKey = "title" | "description" | "price" | "photos" | "sku" | "brand";

/** Where one field lives on the marketplace's form: CSS selector and/or semantic label text (e.g. Facebook React labels). */
export interface FormField {
  key: FieldKey;
  selector?: string;
  iframeSelector?: string;
  label?: string;
  tag?: "input" | "textarea" | "contenteditable";
}

/** How to locate a submit, save, or delist button on the marketplace's own page. */
export interface ActionButtonSpec {
  selectors?: readonly string[];
  labelPattern?: string;
  confirmPattern?: string;
}

/**
 * A marketplace's listing form. In Assisted mode it fills fields and outlines the submit control for a person.
 * In opt-in Auto mode it may click the matching visible, enabled submit/delist button with human-like pacing,
 * falling back to Assisted mode whenever any field is missing or a security check appears.
 */
export interface ListingForm {
  readonly platform: string;
  readonly origins: string[];
  readonly domain: string;
  readonly newUrl: string;
  /** Where one listing is edited, or null when its address is not known. */
  editUrl(listingId: string): string | null;
  /** Dedicated end/delist URL when the marketplace has one; otherwise falls back to listing or edit URL. */
  delistUrl?(listingId: string): string | null;
  isForm(url: URL): boolean;
  /** The listing a page is, or null. The server checks this again. */
  listingId(url: URL): string | null;
  /** Empty when the form has not been seen yet: the person copies from the panel instead. */
  readonly fields: readonly FormField[];
  /** CSS selector outlined in Assisted mode so the person sees where to finish. */
  readonly submit: string | null;
  /** Submit/save button descriptor for opt-in Auto mode on Post/Update. */
  readonly submitAction?: ActionButtonSpec;
  /** Delete/end button descriptor for opt-in Auto mode on Delist. */
  readonly delistAction?: ActionButtonSpec;
  price(amount: number): string;
  description(draft: ListingDraft): string;
  readonly note?: string;
}

const cents = (amount: number) => amount.toFixed(2);
const plain = (draft: ListingDraft) => draft.description ?? "";
const pathId = (pattern: RegExp) => (url: URL) => pattern.exec(url.pathname)?.[1] ?? null;

export const listingForms: readonly ListingForm[] = [
  {
    platform: "eBay",
    origins: ["https://*.ebay.com/*"],
    domain: "ebay.com",
    newUrl: "https://www.ebay.com/sl/sell",
    editUrl: (id) => `https://www.ebay.com/sl/list?mode=ReviseItem&itemId=${encodeURIComponent(id)}`,
    delistUrl: (id) => `https://www.ebay.com/sl/list?mode=EndItem&itemId=${encodeURIComponent(id)}`,
    isForm: (url) => url.pathname === "/lstng" || url.pathname === "/sl/list",
    listingId: pathId(/^\/itm\/(?:[^/]+\/)?(\d{9,15})\/?$/),
    fields: [
      { key: "title", selector: 'input[name="title"]' },
      { key: "price", selector: 'input[name="price"]' },
      {
        key: "description",
        selector: 'textarea[name="description"], [contenteditable="true"][aria-label*="description" i]',
        iframeSelector: '#se-rte-frame__summary, iframe[title="Description"]',
        tag: "contenteditable",
      },
      { key: "photos", selector: "#fehelix-uploader" },
    ],
    submit: 'button.btn--primary[aria-label="Revise it"], button.btn--primary[aria-label="List it"]',
    submitAction: {
      selectors: ['button.btn--primary[aria-label="Revise it"]', 'button.btn--primary[aria-label="List it"]'],
      labelPattern: "^(Revise it|Update listing|List it)$",
    },
    delistAction: {
      labelPattern: "^(End listing|End item|End my listing)$",
      confirmPattern: "^(End listing|Confirm|Yes)$",
    },
    price: cents,
    description: plain,
    note: "Search for a match or continue without one; the form fills in when it opens.",
  },
  {
    platform: "Vinted",
    origins: ["https://*.vinted.com/*"],
    domain: "vinted.com",
    newUrl: "https://www.vinted.com/items/new",
    editUrl: (id) => `https://www.vinted.com/items/${encodeURIComponent(id)}/edit`,
    isForm: (url) => url.pathname === "/items/new" || /^\/items\/\d+\/edit$/.test(url.pathname),
    listingId: pathId(/^\/items\/(\d+)(?:-[^/]*)?\/?$/),
    fields: [
      { key: "photos", selector: '[data-testid="add-photos-input"]' },
      { key: "title", selector: "#title" },
      { key: "description", selector: "#description" },
      { key: "price", selector: "#price" },
    ],
    submit: '[data-testid="upload-form-save-button"]',
    submitAction: {
      selectors: ['[data-testid="upload-form-save-button"]'],
      labelPattern: "^(Upload|Save|Update)$",
    },
    delistAction: {
      labelPattern: "^(Delete|Delete item|Mark as sold|Hide)$",
      confirmPattern: "^(Delete|Confirm|Yes)$",
    },
    price: cents,
    description: plain,
  },
  {
    platform: "Poshmark",
    origins: ["https://*.poshmark.com/*"],
    domain: "poshmark.com",
    newUrl: "https://poshmark.com/create-listing",
    editUrl: (id) => `https://poshmark.com/edit-listing/${encodeURIComponent(id)}`,
    isForm: (url) => url.pathname === "/create-listing" || url.pathname.startsWith("/edit-listing/"),
    listingId: pathId(/^\/listing\/(?:.*-)?([0-9a-f]{24})\/?$/),
    fields: [
      { key: "photos", selector: "#img-file-input" },
      { key: "title", selector: '[data-vv-name="title"]' },
      { key: "description", selector: '[data-vv-name="description"]' },
      { key: "brand", selector: 'input[placeholder*="Brand" i]' },
      { key: "price", selector: '[data-vv-name="listingPrice"]' },
    ],
    submit: '[data-et-name="next"], [data-et-name="update"]',
    submitAction: {
      selectors: ['[data-et-name="update"]', '[data-et-name="list"]', '[data-et-name="next"]'],
      labelPattern: "^(Update|List This Item|Next)$",
      confirmPattern: "^(List This Item|Update|Save)$",
    },
    delistAction: {
      selectors: ['[data-et-name="delete"]'],
      labelPattern: "^(Delete Listing|Delete|Mark Not For Sale)$",
      confirmPattern: "^(Yes|Delete|Confirm)$",
    },
    // Poshmark takes whole dollars.
    price: (amount) => String(Math.round(amount)),
    description: plain,
    note: "Poshmark takes whole dollars, so cents are rounded.",
  },
  {
    platform: "Depop",
    origins: ["https://*.depop.com/*"],
    domain: "depop.com",
    newUrl: "https://www.depop.com/products/create/",
    editUrl: (id) => `https://www.depop.com/products/edit/${encodeURIComponent(id)}/`,
    isForm: (url) => /^\/products\/(?:create|edit\/[^/]+)\/?$/.test(url.pathname),
    listingId: pathId(/^\/products\/(?!create\/?$|edit\/?$)([^/]+)\/?$/),
    fields: [
      { key: "photos", selector: "#upload-input__input" },
      { key: "description", selector: "#description" },
      { key: "price", selector: "#priceAmount__input" },
    ],
    submit: 'button[type="submit"]',
    submitAction: {
      selectors: ['button[type="submit"]'],
      labelPattern: "^(Save changes|Post|Update)$",
    },
    delistAction: {
      labelPattern: "^(Delete|Delete item|Mark as sold)$",
      confirmPattern: "^(Delete|Confirm|Yes)$",
    },
    price: cents,
    // Depop has no title: the first line of the description is what buyers see.
    description: (draft) => [draft.title, draft.description].filter(Boolean).join("\n\n"),
  },
  {
    platform: "Facebook Marketplace",
    origins: ["https://*.facebook.com/*"],
    domain: "facebook.com",
    newUrl: "https://www.facebook.com/marketplace/create/item",
    editUrl: (id) => `https://www.facebook.com/marketplace/edit/?listing_id=${encodeURIComponent(id)}`,
    delistUrl: (id) => `https://www.facebook.com/marketplace/item/${encodeURIComponent(id)}/`,
    isForm: (url) => /^\/marketplace\/(create\/item|edit)\/?/.test(url.pathname),
    listingId: pathId(/^\/marketplace\/item\/(\d+)\/?$/),
    fields: [
      { key: "photos", selector: 'input[type="file"][accept*="image"]' },
      { key: "title", label: "Title", tag: "input" },
      { key: "price", label: "Price", tag: "input" },
      { key: "description", label: "Description", tag: "textarea" },
      { key: "sku", label: "SKU", tag: "input" },
    ],
    submit: '[role="button"][aria-label="Update"], [role="button"][aria-label="Publish"], [role="button"][aria-label="Next"]',
    submitAction: {
      selectors: ['[role="button"][aria-label="Update"]', '[role="button"][aria-label="Publish"]', '[role="button"][aria-label="Next"]'],
      labelPattern: "^(Update|Publish|Next)$",
      confirmPattern: "^(Update|Publish)$",
    },
    delistAction: {
      selectors: ['[role="button"][aria-label="Delete listing"]', '[role="button"][aria-label="Mark as sold"]'],
      labelPattern: "^(Delete listing|Mark as sold|Delete|Mark as Out of Stock)$",
      confirmPattern: "^(Delete|Confirm|Mark as sold)$",
    },
    // Facebook Marketplace takes whole dollars cleanly.
    price: (amount) => String(Math.round(amount)),
    description: plain,
    note: "Select Category and Condition on Facebook Marketplace before publishing a new item.",
  },
  {
    platform: "Mercari",
    origins: ["https://*.mercari.com/*"],
    domain: "mercari.com",
    newUrl: "https://www.mercari.com/sell/",
    editUrl: () => null,
    isForm: () => false,
    listingId: pathId(/^\/(?:us\/)?item\/(m\d+)\/?$/),
    // Not yet seen: Mercari shows its form only to a seller it has verified.
    fields: [],
    submit: null,
    price: cents,
    description: plain,
    note: "Mercari's form is not filled in yet. Copy each field from here.",
  },
];

export function formFor(platform: string | null | undefined): ListingForm | undefined {
  return listingForms.find((form) => form.platform.toLowerCase() === platform?.toLowerCase());
}

/** Whether an address is on the marketplace: https, its own domain, no credentials. */
export function ownsUrl(form: ListingForm, address: string | null | undefined): URL | null {
  try {
    const url = new URL(address ?? "");
    const host = url.hostname === form.domain || url.hostname.endsWith(`.${form.domain}`);
    return url.protocol === "https:" && host && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** Where a task is done. A listing with no known edit/delist page is opened itself; one with no address at all cannot be. */
export function addressFor(form: ListingForm, action: ListingAction, listingId: string | null, listingUrl: string | null): string | null {
  if (action === "Post") {
    return form.newUrl;
  }

  const listing = ownsUrl(form, listingUrl)?.href ?? null;
  const edit = listingId ? form.editUrl(listingId) : null;
  if (action === "Update") {
    return edit ?? listing;
  }

  const delist = listingId && form.delistUrl ? form.delistUrl(listingId) : null;
  return delist ?? listing ?? edit;
}

/** What to write into each field the task changes. On Update, respects `draft.changedFields` so untouched fields are preserved. */
export function valuesFor(form: ListingForm, action: ListingAction, draft: ListingDraft): Partial<Record<FieldKey, string>> {
  if (action === "Delist") {
    return {};
  }

  const price = draft.price == null ? {} : { price: form.price(draft.price) };
  if (action === "Post") {
    return {
      ...price,
      title: draft.title ?? "",
      description: form.description(draft),
      ...(draft.sku ? { sku: draft.sku } : {}),
      ...(draft.brand ? { brand: draft.brand } : {}),
    };
  }

  // Update: only fill fields explicitly included in changedFields (defaulting to ["price"] for legacy tasks).
  const changed = new Set((draft.changedFields && draft.changedFields.length > 0 ? draft.changedFields : ["price"]).map((f) => f.toLowerCase()));
  const out: Partial<Record<FieldKey, string>> = {};
  if (changed.has("price") && draft.price != null) {
    out.price = form.price(draft.price);
  }
  if (changed.has("title") && draft.title) {
    out.title = draft.title;
  }
  if (changed.has("description") && draft.description != null) {
    out.description = form.description(draft);
  } else if (changed.has("title") && form.platform === "Depop") {
    // Depop puts the title on the first line of the description.
    out.description = form.description(draft);
  }

  return out;
}
