export interface PanelView {
  heading: string;
  item: string;
  instruction: string;
  note: string | null;
  error: string | null;
  fields: { label: string; value: string }[];
  /** Outlined, so the person sees where to finish. */
  submit: string | null;
  /** The page is a listing, so confirming can name it. */
  onListing: boolean;
  done: string;
}

/**
 * Draws the panel the person works from. It runs in the extension's own world, in a closed shadow root, and acts only
 * on a real person's click. Self-contained: the browser copies it into the page.
 */
export function drawPanel(view: PanelView): void {
  const id = "haulscout-sync-panel";
  document.getElementById(id)?.remove();
  const host = document.createElement("div");
  host.id = id;
  host.style.cssText = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    .p{width:320px;max-height:70vh;overflow:auto;box-sizing:border-box;padding:16px;border-radius:12px;background:#14201c;color:#f4f1ea;
      font:14px/1.4 system-ui,sans-serif;box-shadow:0 8px 32px rgba(0,0,0,.35)}
    h2{margin:0;font-size:15px} p{margin:6px 0} .m{opacity:.75;font-size:12px} .e{color:#ffb4a6}
    .f{display:flex;gap:8px;align-items:center;margin:4px 0} .f span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    button{font:inherit;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;background:#2c3d37;color:inherit}
    button.y{background:#c8794a;color:#14201c;font-weight:600} button:focus-visible{outline:2px solid #fff;outline-offset:2px}
    .a{display:flex;flex-direction:column;gap:8px;margin-top:12px} button:disabled{opacity:.5}`;
  const panel = document.createElement("section");
  panel.className = "p";
  panel.setAttribute("role", "region");
  panel.setAttribute("aria-label", "HaulScout Sync");

  const line = (text: string, className = "", tag = "p") => {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    panel.append(element);
  };
  line(view.heading, "", "h2");
  line(view.item);
  line(view.instruction);
  if (view.note) line(view.note, "m");
  if (view.error) line(view.error, "e");

  for (const field of view.fields) {
    const row = document.createElement("div");
    row.className = "f";
    const text = document.createElement("span");
    text.textContent = `${field.label}: ${field.value}`;
    text.title = field.value;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", `Copy ${field.label}`);
    copy.addEventListener("click", (event) => {
      if (event.isTrusted) void navigator.clipboard.writeText(field.value).then(() => (copy.textContent = "Copied"), () => undefined);
    });
    row.append(text, copy);
    panel.append(row);
  }

  const actions = document.createElement("div");
  actions.className = "a";
  const answer = (label: string, message: Record<string, unknown>, className = "") => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = className;
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      for (const other of actions.querySelectorAll("button")) other.disabled = true;
      type Extension = { runtime: { sendMessage(message: unknown): Promise<unknown> } };
      const scope = globalThis as unknown as { browser?: Extension; chrome: Extension };
      void (scope.browser ?? scope.chrome).runtime.sendMessage(message);
    });
    actions.append(button);
  };
  if (view.onListing) answer("Done — this page is the listing", { type: "listing-done", useThisPage: true }, "y");
  answer(view.done, { type: "listing-done", useThisPage: false }, view.onListing ? "" : "y");
  answer("Not now", { type: "listing-not-now" });
  panel.append(actions);
  root.append(style, panel);
  document.documentElement.append(host);

  const submit = view.submit ? document.querySelector<HTMLElement>(view.submit) : null;
  if (submit) submit.style.outline = "3px solid #c8794a";
}

export function removePanel(): void {
  document.getElementById("haulscout-sync-panel")?.remove();
}
