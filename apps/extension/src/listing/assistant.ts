import { browser } from "wxt/browser";
import { logActivity } from "../agent/activity";
import type { AgentApi } from "../agent/api";
import { pauseOf } from "../agent/governor";
import { assistsItem, governorItem, listingTasksItem, sessionsItem, updateAssists, type Assist } from "../agent/storage";
import type { ListingAction } from "../agent/types";
import { fillForm, type FillReport } from "./fill";
import { addressFor, formFor, ownsUrl, valuesFor, type ListingForm } from "./forms";
import { drawPanel, removePanel, type PanelView } from "./panel";

const fillWaitMs = 12_000;

const verbs: Record<ListingAction, { heading: (platform: string) => string; instruction: string; done: string }> = {
  Post: {
    heading: (platform) => `Post to ${platform}`,
    instruction: "Check the form, finish what is left, and press the marketplace's own button. Then say so here.",
    done: "I've listed it",
  },
  Update: {
    heading: (platform) => `Update on ${platform}`,
    instruction: "Check the change and save it on the marketplace. Then say so here.",
    done: "I've saved it",
  },
  Delist: {
    heading: (platform) => `Take down from ${platform}`,
    instruction: "End or delete the listing on the marketplace. Then say so here.",
    done: "I've taken it down",
  },
};

/** Opens approved listing changes in a tab the person can see, fills the form, and records what they say happened. */
export class ListingAssistant {
  private readonly filling = new Set<number>();

  constructor(
    private readonly api: AgentApi,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async refresh(): Promise<void> {
    await listingTasksItem.setValue(await this.api.listingTasks());
  }

  async start(taskId: string): Promise<string> {
    const open = Object.entries(await assistsItem.getValue()).find(([, assist]) => assist.task.id === taskId);
    if (open && (await browser.tabs.update(Number(open[0]), { active: true }).catch(() => null))) {
      return "Already open.";
    }

    const task = (await this.api.listingTasks()).find((candidate) => candidate.id === taskId);
    if (!task) {
      throw new Error("That change is no longer waiting.");
    }

    const form = formFor(task.channel);
    if (!form) {
      throw new Error(`This build cannot open ${task.channel} yet. Install the latest build.`);
    }

    if (!(await browser.permissions.contains({ origins: form.origins }))) {
      throw new Error(`Open HaulScout Sync and allow access to ${form.platform} first.`);
    }

    const paused = pauseOf((await governorItem.getValue())[form.platform], this.now().getTime());
    if (paused) {
      throw new Error(`${form.platform} is paused: ${paused.reason}`);
    }

    const session = (await sessionsItem.getValue())[form.platform];
    const opened = await this.api.openListingTask(taskId, session?.signedIn ? session.username : null);
    const address = addressFor(form, task.action!, opened.externalListingId ?? null, opened.listingUrl ?? null);
    const tab = address === null ? null : await browser.tabs.create({ url: address, active: true }).catch(() => null);
    if (tab?.id === undefined) {
      const message = address === null ? `HaulScout does not know this listing's address on ${form.platform}.` : "The browser did not open a tab.";
      await this.api.releaseListingTask(taskId, message);
      throw new Error(message);
    }

    const tabId = tab.id;
    await updateAssists((assists) => ({ ...assists, [tabId]: { task: opened.task!, draft: opened.draft!, report: null } }));
    // The tab may have finished loading before it was remembered.
    await this.noticePage(tabId, (await browser.tabs.get(tabId).catch(() => null))?.url);
    return `Opened on ${form.platform}.`;
  }

  async noticePage(tabId: number, address: string | undefined): Promise<void> {
    const assist = (await assistsItem.getValue())[tabId];
    const form = formFor(assist?.task.channel);
    const url = form ? ownsUrl(form, address) : null;
    if (!assist || !form || !url || this.filling.has(tabId)) {
      return;
    }

    this.filling.add(tabId);
    try {
      let current = assist;
      if (current.report === null && current.task.action !== "Delist" && form.isForm(url)) {
        current = { ...current, report: await this.fill(tabId, form, current) };
        await updateAssists((assists) => (assists[tabId] ? { ...assists, [tabId]: current } : assists));
      }

      await this.draw(tabId, form, current, url, null);
    } catch {
      // The tab moved on or closed mid-way; the next page it shows is looked at afresh.
    } finally {
      this.filling.delete(tabId);
    }
  }

  async done(tabId: number, address: string | undefined, useThisPage: boolean): Promise<void> {
    const assist = (await assistsItem.getValue())[tabId];
    const form = formFor(assist?.task.channel);
    if (!assist || !form) {
      return;
    }

    const url = ownsUrl(form, address);
    const listingUrl = useThisPage && url && form.listingId(url) ? `${url.origin}${url.pathname}` : null;
    try {
      await this.api.completeListingTask(assist.task.id!, listingUrl);
    } catch (error) {
      if (url) await this.draw(tabId, form, assist, url, error instanceof Error ? error.message : "HaulScout could not record it.");
      return;
    }

    await this.forget(tabId);
    await logActivity("success", `${verbs[assist.task.action!].heading(form.platform)}: ${assist.task.itemTitle}.`, this.now());
  }

  /** Put back to waiting: the person said not now, or closed the tab. */
  async letGo(tabId: number): Promise<void> {
    const assist = (await assistsItem.getValue())[tabId];
    if (!assist) {
      return;
    }

    await this.forget(tabId);
    await this.api.releaseListingTask(assist.task.id!, null).catch(() => undefined);
    await this.refresh().catch(() => undefined);
  }

  /** Tabs closed while the background was stopped. */
  async sweep(): Promise<void> {
    for (const tabId of Object.keys(await assistsItem.getValue()).map(Number)) {
      if (!(await browser.tabs.get(tabId).catch(() => null))) {
        await this.letGo(tabId);
      }
    }
  }

  private async forget(tabId: number): Promise<void> {
    await updateAssists((assists) => Object.fromEntries(Object.entries(assists).filter(([key]) => Number(key) !== tabId)));
    await browser.scripting.executeScript({ target: { tabId }, func: removePanel }).catch(() => undefined);
    await this.refresh().catch(() => undefined);
  }

  private async fill(tabId: number, form: ListingForm, assist: Assist): Promise<FillReport> {
    const values = valuesFor(form, assist.task.action!, assist.draft);
    const fields = form.fields.flatMap((field) => {
      const value = values[field.key];
      return value ? [{ key: field.key, selector: field.selector, value }] : [];
    });
    const input = assist.task.action === "Post" ? form.fields.find((field) => field.key === "photos") : undefined;
    const photos = input ? { selector: input.selector, files: await this.photos(assist.task.id!, assist.draft.photoIds ?? []) } : null;
    const [first] = await browser.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: fillForm,
      args: [{ fields, photos, replace: assist.task.action === "Update", waitMs: fillWaitMs }],
    });
    return (first?.result as FillReport | undefined) ?? { filled: [], left: fields.map((field) => field.key) };
  }

  private async photos(taskId: string, ids: readonly string[]) {
    const files: { name: string; type: string; base64: string }[] = [];
    for (const id of ids) {
      // One that cannot be read is left out; the person sees the photos on the form before submitting.
      const photo = await this.api.listingPhoto(taskId, id).catch(() => null);
      if (photo) {
        files.push({ name: `photo-${files.length + 1}.${photo.type.split("/")[1] ?? "jpg"}`, ...photo });
      }
    }
    return files;
  }

  private async draw(tabId: number, form: ListingForm, assist: Assist, url: URL, error: string | null): Promise<void> {
    await browser.scripting.executeScript({ target: { tabId }, func: drawPanel, args: [panelView(form, assist, url, error)] });
  }
}

/** What the panel says: what was filled, what is left, and every value ready to copy. */
export function panelView(form: ListingForm, assist: Assist, url: URL, error: string | null): PanelView {
  const { task, draft, report } = assist;
  const verb = verbs[task.action!];
  const left = report?.left ?? [];
  const all: [string, string | null | undefined][] =
    task.action === "Delist"
      ? []
      : task.action === "Update"
        ? [["Price", draft.price == null ? null : form.price(draft.price)]]
        : [
            ["Title", draft.title],
            ["Description", form.description(draft)],
            ["Price", draft.price == null ? null : form.price(draft.price)],
            ["Brand", draft.brand],
            ["Category", draft.category],
            ["Condition", draft.condition],
            ["Size", draft.size],
            ["Color", (draft.colors ?? []).join(", ")],
          ];
  const filled = report && report.filled.length > 0 ? `Filled in: ${report.filled.join(", ")}.` : null;
  const missed = left.length > 0 ? `Left for you: ${left.join(", ")}.` : null;
  return {
    heading: verb.heading(form.platform),
    item: task.itemTitle ?? "",
    instruction: verb.instruction,
    note: [filled, missed, task.action === "Post" ? form.note : null].filter(Boolean).join(" ") || null,
    error,
    fields: all.flatMap(([label, value]) => (value ? [{ label, value }] : [])),
    submit: form.isForm(url) && task.action !== "Delist" ? form.submit : null,
    onListing: task.action === "Post" && form.listingId(url) !== null,
    done: verb.done,
  };
}

