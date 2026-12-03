import type { ListingAction, ListingDraft } from "../agent/types";

export type FieldKey = "title" | "description" | "price" | "photos";

/** Where one field is on the marketplace's form. */
export interface FormField {
  key: FieldKey;
  selector: string;
}

/**
 * A marketplace's listing form. It says where fields are and which button submits; nothing here presses that button.
 * A person does, and then says so.
 */
export interface ListingForm {
  readonly platform: string;
  readonly origins: string[];
  readonly domain: string;
  readonly newUrl: string;
  /** Where one listing is edited, or null when its address is not known. */
  editUrl(listingId: string): string | null;
  isForm(url: URL): boolean;
  /** The listing a page is, or null. The server checks this again. */
  listingId(url: URL): string | null;
  /** Empty when the form has not been seen yet: the person copies from the panel instead. */
  readonly fields: readonly FormField[];
  /** What to point at, so the person sees where to finish. */
  readonly submit: string | null;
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
    isForm: (url) => url.pathname === "/lstng",
    listingId: pathId(/^\/itm\/(?:[^/]+\/)?(\d{9,15})\/?$/),
    // The description is a rich-text frame, which a script cannot fill without rewriting eBay's editor.
    fields: [
      { key: "title", selector: 'input[name="title"]' },
      { key: "price", selector: 'input[name="price"]' },
      { key: "photos", selector: "#fehelix-uploader" },
    ],
    submit: null,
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
      { key: "price", selector: '[data-vv-name="listingPrice"]' },
    ],
    submit: '[data-et-name="next"], [data-et-name="update"]',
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
    submit: null,
    price: cents,
    // Depop has no title: the first line of the description is what buyers see.
    description: (draft) => [draft.title, draft.description].filter(Boolean).join("\n\n"),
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

/** Where a task is done. A listing with no known edit page is opened itself; one with no address at all cannot be. */
export function addressFor(form: ListingForm, action: ListingAction, listingId: string | null, listingUrl: string | null): string | null {
  if (action === "Post") {
    return form.newUrl;
  }

  const listing = ownsUrl(form, listingUrl)?.href ?? null;
  const edit = listingId ? form.editUrl(listingId) : null;
  return action === "Update" ? (edit ?? listing) : (listing ?? edit);
}

/** What to type into each field the task changes. */
export function valuesFor(form: ListingForm, action: ListingAction, draft: ListingDraft): Partial<Record<FieldKey, string>> {
  if (action === "Delist") {
    return {};
  }

  const price = draft.price == null ? {} : { price: form.price(draft.price) };
  return action === "Update" ? price : { ...price, title: draft.title ?? "", description: form.description(draft) };
}
