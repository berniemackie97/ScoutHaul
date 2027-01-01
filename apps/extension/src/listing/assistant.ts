import { browser } from "wxt/browser";
import { logActivity } from "../agent/activity";
import type { AgentApi } from "../agent/api";
import { initialGovernorState, pauseOf, recordOutcome, recordWrite, writeSlot } from "../agent/governor";
import { assistsItem, governorItem, listingTasksItem, sessionsItem, updateAssists, updateGovernor, type Assist } from "../agent/storage";
import type { ListingAction, ListingExecutionMode } from "../agent/types";
import { fillForm, verifySubmit, type FillReport, type SubmitCheckResult } from "./fill";
import { addressFor, formFor, ownsUrl, valuesFor, type ListingForm } from "./forms";
import { drawPanel, removePanel, type PanelView } from "./panel";

const fillWaitMs = 12_000;
const postSubmitWaitMs = 2_500;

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

/**
 * Executes approved listing changes on marketplaces:
 * - Assisted mode (default): opens a visible tab, prefills title/description/price/photos, draws the confirm panel,
 *   and never presses the marketplace's submit button.
 * - Opt-in Auto mode: checks governor write pacing/caps, prefills and submits with human-like pacing, and
 *   automatically falls back to the Assisted panel if anything is missing or a security check appears.
 */
export class ListingAssistant {
  private readonly filling = new Set<number>();
  private autoRunning = false;

  constructor(
    private readonly api: AgentApi,
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async refresh(): Promise<void> {
    await listingTasksItem.setValue(await this.api.listingTasks());
  }

  /**
   * Called calmly on heartbeat: runs at most ONE waiting Auto-mode task per platform per check-in,
   * strictly respecting the governor's write spacing and hourly ceiling so marketplaces never see bot bursts.
   */
  async runAutoQueue(): Promise<void> {
    if (this.autoRunning) {
      return;
    }

    this.autoRunning = true;
    try {
      const tasks = await this.api.listingTasks().catch(() => []);
      await listingTasksItem.setValue(tasks);
      const pendingAuto = tasks.filter((task) => task.status === "Approved" && task.executionMode === "Auto" && task.id);
      if (pendingAuto.length === 0) {
        return;
      }

      const attemptedPlatforms = new Set<string>();
      for (const task of pendingAuto) {
        const form = formFor(task.channel);
        if (!form || attemptedPlatforms.has(form.platform)) {
          continue;
        }

        if (!(await browser.permissions.contains({ origins: form.origins }).catch(() => false))) {
          continue;
        }

        const state = (await governorItem.getValue())[form.platform] ?? initialGovernorState();
        const slot = writeSlot(state, this.now().getTime());
        if (!slot.allowed || slot.waitMs > 0) {
          continue;
        }

        attemptedPlatforms.add(form.platform);
        try {
          await this.start(task.id!, { background: true });
        } catch {
          // Recorded on server or logged; next heartbeat tries again if appropriate.
        }
      }
    } finally {
      this.autoRunning = false;
    }
  }

  async start(taskId: string, options: { background?: boolean } = {}): Promise<string> {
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

    const nowMs = this.now().getTime();
    const governorState = (await governorItem.getValue())[form.platform] ?? initialGovernorState();
    const paused = pauseOf(governorState, nowMs);
    if (paused) {
      throw new Error(`${form.platform} is paused: ${paused.reason}`);
    }

    const requestedMode: ListingExecutionMode = task.executionMode === "Auto" ? "Auto" : "Assisted";
    if (requestedMode === "Auto") {
      const slot = writeSlot(governorState, nowMs);
      if (!slot.allowed) {
        throw new Error(slot.reason);
      }
      if (slot.waitMs > 0 && options.background) {
        throw new Error(`Waiting ${Math.ceil(slot.waitMs / 1000)}s before the next automated change on ${form.platform}.`);
      }
    }

    const session = (await sessionsItem.getValue())[form.platform];
    const opened = await this.api.openListingTask(taskId, session?.signedIn ? session.username : null);
    const executionMode: ListingExecutionMode = opened.executionMode === "Auto" ? "Auto" : requestedMode;
    const address = addressFor(form, task.action!, opened.externalListingId ?? null, opened.listingUrl ?? null);
    const tab = address === null
      ? null
      : await browser.tabs.create({ url: address, active: !(options.background && executionMode === "Auto") }).catch(() => null);
    if (tab?.id === undefined) {
      const message = address === null ? `HaulScout does not know this listing's address on ${form.platform}.` : "The browser did not open a tab.";
      await this.api.releaseListingTask(taskId, message);
      throw new Error(message);
    }

    const tabId = tab.id;
    await updateAssists((assists) => ({
      ...assists,
      [tabId]: {
        task: opened.task!,
        draft: opened.draft!,
        executionMode,
        autoBackground: Boolean(options.background && executionMode === "Auto"),
        report: null,
      },
    }));
    // The tab may have finished loading before it was remembered.
    await this.noticePage(tabId, (await browser.tabs.get(tabId).catch(() => null))?.url);
    return executionMode === "Auto" ? `Running automated ${task.action?.toLowerCase()} on ${form.platform}.` : `Opened on ${form.platform}.`;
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
      const shouldRunAction = current.report === null
        && (current.task.action === "Delist" ? current.executionMode === "Auto" : form.isForm(url));

      if (shouldRunAction) {
        const auto = current.executionMode === "Auto";
        if (auto) {
          await updateGovernor(form.platform, (state) => recordWrite(state, this.now().getTime()));
        }

        const report = await this.fill(tabId, form, current, auto);
        current = { ...current, report };
        await updateAssists((assists) => (assists[tabId] ? { ...assists, [tabId]: current } : assists));

        if (report.challengeDetected) {
          await updateGovernor(form.platform, (state) => recordOutcome(state, "challenge", this.now().getTime(), form.platform));
          await logActivity("warning", `${form.platform} showed a security check during ${current.task.action}. Paused and switched to Assisted mode.`, this.now());
          if (current.autoBackground) {
            await browser.tabs.update(tabId, { active: true }).catch(() => undefined);
          }
          await this.draw(tabId, form, current, url, report.fallbackReason ?? "Security check detected — complete it manually.");
          return;
        }

        if (auto && report.submitted) {
          await this.sleep(postSubmitWaitMs);
          const verified = await this.checkSubmitOutcome(tabId);
          if (verified.challengeDetected) {
            await updateGovernor(form.platform, (state) => recordOutcome(state, "challenge", this.now().getTime(), form.platform));
            await logActivity("warning", `${form.platform} showed a security check after submitting. Switched to Assisted mode.`, this.now());
            if (current.autoBackground) {
              await browser.tabs.update(tabId, { active: true }).catch(() => undefined);
            }
            await this.draw(tabId, form, current, url, verified.errorText ?? "Security check detected — finish manually.");
            return;
          }

          if (!verified.ok) {
            if (current.autoBackground) {
              await browser.tabs.update(tabId, { active: true }).catch(() => undefined);
            }
            await this.draw(tabId, form, current, url, `Marketplace validation error: ${verified.errorText ?? "Check required fields."}`);
            return;
          }

          const afterUrl = (await browser.tabs.get(tabId).catch(() => null))?.url ?? address;
          const after = ownsUrl(form, afterUrl);
          const listingUrl = after && form.listingId(after) ? `${after.origin}${after.pathname}` : null;
          await this.api.completeListingTask(current.task.id!, listingUrl);
          await this.forget(tabId);
          if (current.autoBackground) {
            await browser.tabs.remove(tabId).catch(() => undefined);
          }
          await logActivity("success", `Auto-${verbs[current.task.action!].heading(form.platform)}: ${current.task.itemTitle}.`, this.now());
          return;
        }

        if (auto && !report.submitted) {
          // Graceful fallback to Assisted mode so the user can finish without losing progress.
          if (current.autoBackground) {
            await browser.tabs.update(tabId, { active: true }).catch(() => undefined);
          }
          await this.draw(tabId, form, current, url, report.fallbackReason ?? "Switched to Assisted mode to finish.");
          return;
        }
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

  private async fill(tabId: number, form: ListingForm, assist: Assist, autoSubmit: boolean): Promise<FillReport> {
    const action = assist.task.action!;
    const isDelist = action === "Delist";
    const values = valuesFor(form, action, assist.draft);
    const fields = isDelist
      ? []
      : form.fields.flatMap((field) => {
          const value = values[field.key];
          return value
            ? [{ key: field.key, selector: field.selector, iframeSelector: field.iframeSelector, label: field.label, tag: field.tag, value }]
            : [];
        });
    const photoField = action === "Post" ? form.fields.find((field) => field.key === "photos" && field.selector) : undefined;
    const photos = photoField?.selector
      ? { selector: photoField.selector, files: await this.photos(assist.task.id!, assist.draft.photoIds ?? []) }
      : null;
    const actionButton = isDelist ? (form.delistAction ?? null) : (form.submitAction ?? null);

    const [first] = await browser.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: fillForm,
      args: [
        {
          fields,
          photos,
          replace: action === "Update",
          waitMs: fillWaitMs,
          autoSubmit,
          actionButton,
          isDelist,
        },
      ],
    });
    return (first?.result as FillReport | undefined) ?? { filled: [], left: fields.map((field) => field.key), submitted: false };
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

  private async checkSubmitOutcome(tabId: number): Promise<SubmitCheckResult> {
    try {
      const [first] = await browser.scripting.executeScript({ target: { tabId }, func: verifySubmit });
      return (first?.result as SubmitCheckResult | undefined) ?? { ok: true, challengeDetected: false, errorText: null };
    } catch {
      // Tab navigated away cleanly during script injection — treat as submitted.
      return { ok: true, challengeDetected: false, errorText: null };
    }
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
  const changed = new Set((draft.changedFields && draft.changedFields.length > 0 ? draft.changedFields : ["price"]).map((f) => f.toLowerCase()));
  const all: [string, string | null | undefined][] =
    task.action === "Delist"
      ? []
      : task.action === "Update"
        ? [
            ...(changed.has("title") ? ([["Title", draft.title]] as [string, string | null | undefined][]) : []),
            ...(changed.has("description") ? ([["Description", form.description(draft)]] as [string, string | null | undefined][]) : []),
            ...(changed.has("price") ? ([["Price", draft.price == null ? null : form.price(draft.price)]] as [string, string | null | undefined][]) : []),
          ]
        : [
            ["Title", draft.title],
            ["Description", form.description(draft)],
            ["Price", draft.price == null ? null : form.price(draft.price)],
            ["Brand", draft.brand],
            ["Category", draft.category],
            ["Condition", draft.condition],
            ["Size", draft.size],
            ["Color", (draft.colors ?? []).join(", ")],
            ["SKU", draft.sku],
          ];
  const filled = report && report.filled.length > 0 ? `Filled in: ${report.filled.join(", ")}.` : null;
  const missed = left.length > 0 ? `Left for you: ${left.join(", ")}.` : null;
  const rationale = task.rationale ? `Why: ${task.rationale}` : null;
  return {
    heading: verb.heading(form.platform),
    item: task.itemTitle ?? "",
    instruction: verb.instruction,
    note: [filled, missed, rationale, task.action === "Post" ? form.note : null].filter(Boolean).join(" ") || null,
    error,
    fields: all.flatMap(([label, value]) => (value ? [{ label, value }] : [])),
    submit: form.isForm(url) && task.action !== "Delist" ? form.submit : null,
    onListing: task.action === "Post" && form.listingId(url) !== null,
    done: verb.done,
  };
}
