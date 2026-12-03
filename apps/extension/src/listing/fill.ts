export interface FillRequest {
  fields: { key: string; selector: string; value: string }[];
  photos: { selector: string; files: { name: string; type: string; base64: string }[] } | null;
  /** Replace what a field holds. When posting, what is already there was put there by the person. */
  replace: boolean;
  waitMs: number;
}

export interface FillReport {
  filled: string[];
  left: string[];
}

/**
 * Types into the form, in the page's own world so the page's own code sees it. Self-contained: the browser copies it
 * into the page. It sets values and nothing else — it never presses a button or submits a form.
 */
export async function fillForm(request: FillRequest): Promise<FillReport> {
  const report: FillReport = { filled: [], left: [] };
  const wanted = [...request.fields.map((field) => field.selector), ...(request.photos ? [request.photos.selector] : [])];
  const deadline = Date.now() + request.waitMs;
  while (wanted.some((selector) => document.querySelector(selector) === null) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const announce = (element: Element) => {
    for (const type of ["input", "change"]) {
      element.dispatchEvent(new Event(type, { bubbles: true }));
    }
  };

  for (const field of request.fields) {
    const element = document.querySelector(field.selector);
    const typed = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
    if (!typed || element.disabled || element.readOnly || (!request.replace && element.value.trim() !== "" && element.value !== field.value)) {
      report.left.push(field.key);
      continue;
    }

    // The page's framework watches its own copy of the setter; the element's own is what it listens for.
    const own = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(own, "value")?.set?.call(element, field.value);
    announce(element);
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
    } else {
      report.left.push("photos");
    }
  }

  return report;
}
