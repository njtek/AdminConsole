/** The console's shared components. Pages use only these, never raw controls. Styles are in public/static/app.css. */

import { Html, html } from "./html";

type Variant = "primary" | "default" | "danger";

export function Button(p: {
  label: string;
  variant?: Variant;
  type?: "submit" | "button";
  name?: string;
  value?: string;
  form?: string;
  size?: "sm" | "md";
  busy?: string; // text while the form is sending
  ariaLabel?: string;
  data?: Record<string, string>;
}): Html {
  const data = Object.entries(p.data ?? {}).map(([k, v]) => html` data-${k}="${v}"`);
  return html`<button class="btn btn-${p.variant ?? "default"} btn-${p.size ?? "md"}" type="${p.type ?? "submit"}"${
    p.name ? html` name="${p.name}" value="${p.value ?? ""}"` : ""
  }${p.form ? html` form="${p.form}"` : ""}${p.ariaLabel ? html` aria-label="${p.ariaLabel}"` : ""} data-busy="${
    p.busy ?? "Saving…"
  }"${data}>${p.label}</button>`;
}

export function LinkButton(p: { label: string; href: string; variant?: Variant; external?: boolean }): Html {
  return html`<a class="btn btn-${p.variant ?? "default"} btn-md" href="${p.href}"${
    p.external ? html` target="_blank" rel="noopener"` : ""
  }>${p.label}</a>`;
}

let fieldCount = 0;

export function Field(p: {
  label: string;
  name: string;
  type?: "text" | "email" | "password" | "number" | "url";
  value?: string;
  hint?: string;
  required?: boolean;
  placeholder?: string;
  form?: string;
  size?: "sm" | "md";
  autocomplete?: string;
  step?: string;
  min?: string;
  hideLabel?: boolean;
}): Html {
  const id = `f${++fieldCount}`;
  return html`<div class="field field-${p.size ?? "md"}">
    <label for="${id}"${p.hideLabel ? html` class="sr-only"` : ""}>${p.label}</label>
    <input class="input" id="${id}" name="${p.name}" type="${p.type ?? "text"}" value="${p.value ?? ""}"${
      p.required ? html` required` : ""
    }${p.placeholder ? html` placeholder="${p.placeholder}"` : ""}${p.form ? html` form="${p.form}"` : ""}${
      p.step ? html` step="${p.step}"` : ""
    }${p.min ? html` min="${p.min}"` : ""} autocomplete="${p.autocomplete ?? "off"}"${
      p.hint ? html` aria-describedby="${id}-hint"` : ""
    }>
    ${p.hint ? html`<p class="hint" id="${id}-hint">${p.hint}</p>` : ""}
  </div>`;
}

export function TextArea(p: { label: string; name: string; value: string; hint?: string; rows?: number }): Html {
  const id = `f${++fieldCount}`;
  return html`<div class="field">
    <label for="${id}">${p.label}</label>
    <textarea class="input" id="${id}" name="${p.name}" rows="${p.rows ?? 6}"${
      p.hint ? html` aria-describedby="${id}-hint"` : ""
    }>${p.value}</textarea>
    ${p.hint ? html`<p class="hint" id="${id}-hint">${p.hint}</p>` : ""}
  </div>`;
}

/** An on/off setting. */
export function Toggle(p: { label: string; name: string; checked: boolean; form?: string; hideLabel?: boolean }): Html {
  return html`<label class="toggle">
    <input type="checkbox" role="switch" name="${p.name}" value="1"${p.checked ? html` checked` : ""}${
      p.form ? html` form="${p.form}"` : ""
    }>
    <span class="toggle-track" aria-hidden="true"></span>
    <span${p.hideLabel ? html` class="sr-only"` : ""}>${p.label}</span>
  </label>`;
}

/** Tick an item in a list. */
export function Checkbox(p: {
  label: string;
  name: string;
  value: string;
  checked: boolean;
  form?: string;
  hideLabel?: boolean;
}): Html {
  return html`<label class="check">
    <input type="checkbox" name="${p.name}" value="${p.value}"${p.checked ? html` checked` : ""}${
      p.form ? html` form="${p.form}"` : ""
    }>
    <span${p.hideLabel ? html` class="sr-only"` : ""}>${p.label}</span>
  </label>`;
}

export function Select(p: { label: string; name: string; options: { value: string; label: string }[] }): Html {
  const id = `f${++fieldCount}`;
  return html`<div class="field">
    <label for="${id}">${p.label}</label>
    <select class="input" id="${id}" name="${p.name}">${p.options.map(
      (o) => html`<option value="${o.value}">${o.label}</option>`,
    )}</select>
  </div>`;
}

export function StatusPill(p: { tone: "good" | "warn" | "muted"; text: string }): Html {
  return html`<span class="pill pill-${p.tone}">${p.text}</span>`;
}

export function Callout(p: { tone: "info" | "success" | "warn" | "error"; text: string | Html; action?: Html }): Html {
  const role = p.tone === "error" ? "alert" : "status";
  return html`<div class="callout callout-${p.tone}" role="${role}"><p>${p.text}</p>${p.action ?? ""}</div>`;
}

export function EmptyState(p: { text: string; action?: Html }): Html {
  return html`<div class="empty"><p>${p.text}</p>${p.action ?? ""}</div>`;
}

export function DataTable(p: { caption: string; headers: string[]; rows: Html[][] }): Html {
  return html`<div class="table-wrap"><table class="table">
    <caption class="sr-only">${p.caption}</caption>
    <thead><tr>${p.headers.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
    <tbody>${p.rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

export function Disclosure(p: { summary: string; body: Html }): Html {
  return html`<details class="disclosure"><summary>${p.summary}</summary><div class="disclosure-body">${p.body}</div></details>`;
}

export function Card(p: { title: string; text?: string; body: Html; aside?: Html }): Html {
  return html`<section class="card">
    <div class="card-head"><div><h2>${p.title}</h2>${p.text ? html`<p class="muted">${p.text}</p>` : ""}</div>${
      p.aside ?? ""
    }</div>
    ${p.body}
  </section>`;
}

/**
 * A button that asks first. It opens a dialog (public/static/app.js) with the question and a button that sends
 * the form; without scripts the button sends the form straight away.
 */
export function ConfirmForm(p: {
  action: string;
  label: string;
  title: string;
  text: string;
  confirm: string;
  hidden?: Record<string, string>;
  variant?: Variant;
  size?: "sm" | "md";
}): Html {
  const hidden = Object.entries(p.hidden ?? {}).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`);
  return html`<form method="post" action="${p.action}" class="inline">
    ${hidden}
    ${Button({
      label: p.label,
      variant: p.variant ?? "default",
      size: p.size,
      busy: "Working…",
      data: { "confirm-title": p.title, "confirm-text": p.text, "confirm-ok": p.confirm },
    })}
  </form>`;
}

/** Pick one of 2 to 5 views. Each option is a link, so the choice lives in the address. */
export function Segmented(p: { label: string; options: { label: string; href: string; current: boolean }[] }): Html {
  return html`<nav class="segmented" aria-label="${p.label}">${p.options.map(
    (o) => html`<a href="${o.href}"${o.current ? html` aria-current="page"` : ""}>${o.label}</a>`,
  )}</nav>`;
}

/** One headline number with its label. */
export function Stat(p: { label: string; value: string; note?: string }): Html {
  return html`<div class="stat"><p class="stat-label">${p.label}</p><p class="stat-value">${p.value}</p>${
    p.note ? html`<p class="hint">${p.note}</p>` : ""
  }</div>`;
}

/** Text that may be long: cut with "…", full text on hover. */
export function Clip(p: { text: string; width?: "sm" | "md" }): Html {
  return html`<span class="clip clip-${p.width ?? "md"}" title="${p.text}">${p.text}</span>`;
}

/** Numbered steps the owner does by hand. */
export function Steps(p: { label: string; items: (string | Html)[] }): Html {
  return html`<ol class="steps" aria-label="${p.label}">${p.items.map((i) => html`<li>${i}</li>`)}</ol>`;
}
