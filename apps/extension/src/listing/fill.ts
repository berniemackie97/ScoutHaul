import type { ActionButtonSpec } from "./forms";

export interface FillFieldSpec {
  key: string;
  selector?: string;
  iframeSelector?: string;
  label?: string;
  tag?: "input" | "textarea" | "contenteditable";
  value: string;
}

export interface FillRequest {
  fields: FillFieldSpec[];
  photos: { selector: string; files: { name: string; type: string; base64: string }[] } | null;
  /** Replace what a field holds. When posting, what is already there was put there by the person. */
  replace: boolean;
  waitMs: number;
  /** Only true when the account/task explicitly opted into Auto execution mode. */
  autoSubmit?: boolean;
  /** Button descriptor to click in opt-in Auto mode after human-paced review delay. */
  actionButton?: ActionButtonSpec | null;
  /** When true, runs a delist button click + optional confirmation click instead of filling form fields. */
  isDelist?: boolean;
  /** Override pacing delays (0 in unit tests; randomized human timing in real browsers). */
  paceMs?: number;
}

export interface FillReport {
  filled: string[];
  left: string[];
  submitted?: boolean;
  challengeDetected?: boolean;
  fallbackReason?: string | null;
}

/**
 * Fills marketplace form fields in the page's own MAIN world so React/Vue/eBay state updates cleanly.
 * Self-contained: the browser copies this function into the page.
 *
 * In Assisted mode (`autoSubmit !== true`), this NEVER clicks any button or submits any form.
 * In opt-in Auto mode (`autoSubmit === true`), it checks for security challenges, verifies all requested fields
 * filled cleanly, pauses with human-like jitter, and clicks only a visible, enabled matching button — otherwise
 * reporting `submitted: false` so the extension falls back gracefully to the Assisted human panel.
 */
export async function fillForm(request: FillRequest): Promise<FillReport> {
  const report: FillReport = { filled: [], left: [], submitted: false, challengeDetected: false, fallbackReason: null };
  const sleep = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
  const jitter = (base: number) => (request.paceMs === 0 ? 0 : Math.round(base * (0.75 + Math.random() * 0.6)));

  const isChallengePage = () => {
    const href = location.href;
    if (/splashui\/(challenge|captcha)|\/checkpoint|cdn-cgi\/challenge|two_step_verification/i.test(href)) {
      return true;
    }
    const text = (document.body?.innerText || "").slice(0, 1200);
    return /verify you are human|complete this security check|enter the characters you see|please verify yourself/i.test(text);
  };

  if (isChallengePage()) {
    report.challengeDetected = true;
    report.fallbackReason = "Security check detected on the page.";
    return report;
  }

  const findByLabel = (labelText: string, tag?: "input" | "textarea" | "contenteditable"): Element | null => {
    const wanted = labelText.trim().toLowerCase();
    for (const label of document.querySelectorAll("label")) {
      const text = (label.textContent || "").trim().toLowerCase();
      if (!text.startsWith(wanted)) continue;
      const selector = tag === "textarea" ? "textarea" : tag === "input" ? 'input:not([type="hidden"])' : 'input:not([type="hidden"]), textarea';
      const inside = label.querySelector(selector);
      if (inside) return inside;
      const forId = label.getAttribute("for");
      if (forId) {
        const linked = document.getElementById(forId);
        if (linked) return linked;
      }
    }
    const aria = document.querySelector(`[aria-label="${labelText}" i]`);
    return aria;
  };

  const locateField = (field: FillFieldSpec): Element | null => {
    if (field.selector) {
      const direct = document.querySelector(field.selector);
      if (direct) return direct;
    }
    if (field.label) {
      return findByLabel(field.label, field.tag);
    }
    return null;
  };

  const findVisibleButton = (spec: ActionButtonSpec | null | undefined, useConfirm = false): HTMLElement | null => {
    if (!spec) return null;
    const isUsable = (el: Element): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      if (el instanceof HTMLButtonElement && el.disabled) return false;
      if (el.getAttribute("aria-disabled") === "true") return false;
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden";
    };

    const patternText = useConfirm ? spec.confirmPattern : spec.labelPattern;
    const regex = patternText ? new RegExp(patternText, "i") : null;

    if (!useConfirm && spec.selectors) {
      for (const sel of spec.selectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (!isUsable(el)) continue;
          const text = ((el.getAttribute("aria-label") || "") + " " + (el.textContent || "")).trim();
          if (!regex || regex.test(text) || regex.test((el.textContent || "").trim())) {
            return el;
          }
        }
      }
    }

    if (regex) {
      for (const el of document.querySelectorAll('button, [role="button"], input[type="submit"]')) {
        if (!isUsable(el)) continue;
        const label = (el.getAttribute("aria-label") || "").trim();
        const text = (el.textContent || (el as HTMLInputElement).value || "").trim();
        if (regex.test(text) || (label && regex.test(label))) {
          return el;
        }
      }
    }

    return null;
  };

  const deadline = Date.now() + request.waitMs;
  if (request.isDelist) {
    while (request.actionButton && !findVisibleButton(request.actionButton) && Date.now() < deadline) {
      await sleep(250);
    }
  } else {
    while (
      (request.fields.some((field) => locateField(field) === null)
        || (request.photos && document.querySelector(request.photos.selector) === null))
      && Date.now() < deadline
    ) {
      await sleep(200);
    }
  }

  const announce = (element: Element) => {
    for (const type of ["input", "change"]) {
      element.dispatchEvent(new Event(type, { bubbles: true }));
    }
  };

  for (const field of request.fields) {
    const element = locateField(field);
    if (!element) {
      report.left.push(field.key);
      continue;
    }

    if (element instanceof HTMLElement && element.isContentEditable) {
      const existing = (element.textContent || "").trim();
      if (!request.replace && existing !== "" && existing !== field.value) {
        report.left.push(field.key);
        continue;
      }
      element.focus();
      await sleep(jitter(120));
      element.textContent = field.value;
      announce(element);
      element.blur();
      report.filled.push(field.key);
      continue;
    }

    const typed = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
    if (!typed || element.disabled || element.readOnly || (!request.replace && element.value.trim() !== "" && element.value !== field.value)) {
      report.left.push(field.key);
      continue;
    }

    element.focus();
    await sleep(jitter(140));
    // The page's framework watches its own copy of the setter; the element's own is what it listens for.
    const own = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(own, "value")?.set?.call(element, field.value);
    announce(element);
    await sleep(jitter(100));
    element.blur();

    // Sync same-origin rich-text preview iframe when present (e.g. eBay's #se-rte-frame__summary).
    if (field.iframeSelector) {
      try {
        const frame = document.querySelector(field.iframeSelector);
        if (frame instanceof HTMLIFrameElement && frame.contentDocument?.body) {
          frame.contentDocument.body.textContent = field.value;
          frame.contentDocument.body.dispatchEvent(new Event("input", { bubbles: true }));
        }
      } catch {
        // Cross-origin frame: leave backing textarea value in place.
      }
    }

    (element.value === "" && field.value !== "" ? report.left : report.filled).push(field.key);
  }

  if (request.photos && request.photos.files.length > 0) {
    const input = document.querySelector(request.photos.selector);
    if (input instanceof HTMLInputElement && input.type === "file") {
      const chosen = new DataTransfer();
      for (const file of request.photos.files) {
        const bytes = Uint8Array.from(atob(file.base64), (character) => character.charCodeAt(0));
        chosen.items.add(new File([bytes], file.name, { type: file.type }));
      }
      input.files = chosen.files;
      announce(input);
      report.filled.push("photos");
      await sleep(jitter(600));
    } else {
      report.left.push("photos");
    }
  }

  // Strictly opt-in Auto execution: Assisted mode NEVER clicks anything.
  if (!request.autoSubmit) {
    return report;
  }

  if (isChallengePage()) {
    report.challengeDetected = true;
    report.fallbackReason = "Security check appeared while preparing the form.";
    return report;
  }

  if (!request.isDelist && report.left.length > 0) {
    report.fallbackReason = `Could not auto-fill ${report.left.join(", ")} — switched to Assisted mode so you can finish.`;
    return report;
  }

  const button = findVisibleButton(request.actionButton);
  if (!button) {
    report.fallbackReason = "The marketplace's submit/delist button was not ready or is disabled — finish it here.";
    return report;
  }

  // Human-like pause before pressing the marketplace's own button.
  await sleep(jitter(1600));
  button.scrollIntoView?.({ behavior: "smooth", block: "center" });
  await sleep(jitter(350));
  button.click();

  // Optional second-step confirmation (e.g. Delete listing -> Confirm, or Poshmark Next -> List).
  if (request.actionButton?.confirmPattern) {
    await sleep(jitter(1100));
    const confirmBtn = findVisibleButton(request.actionButton, true);
    if (confirmBtn && confirmBtn !== button) {
      await sleep(jitter(450));
      confirmBtn.click();
    }
  }

  report.submitted = true;
  return report;
}

export interface SubmitCheckResult {
  ok: boolean;
  challengeDetected: boolean;
  errorText: string | null;
}

/**
 * Runs after an opt-in Auto click to confirm the marketplace did not show a validation error or
 * security challenge instead of saving. Self-contained: injected into the tab.
 */
export function verifySubmit(): SubmitCheckResult {
  const href = location.href;
  const bodyText = (document.body?.innerText || "").slice(0, 1500);
  if (
    /splashui\/(challenge|captcha)|\/checkpoint|cdn-cgi\/challenge|two_step_verification/i.test(href)
    || /verify you are human|complete this security check|enter the characters you see|please verify yourself/i.test(bodyText)
  ) {
    return { ok: false, challengeDetected: true, errorText: "Security check appeared after submitting." };
  }

  const candidates = document.querySelectorAll('[role="alert"], [aria-live="assertive"], .error-message, .field-error');
  for (const el of candidates) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const text = (el.textContent || "").trim();
    if (
      text.length >= 4
      && text.length <= 240
      && /(required|invalid|please enter|something went wrong|could not|error|missing|must be|select a|choose a)/i.test(text)
    ) {
      return { ok: false, challengeDetected: false, errorText: text };
    }
  }

  return { ok: true, challengeDetected: false, errorText: null };
}
