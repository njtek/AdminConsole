import { Callout } from "./components";
import { Html, html } from "./html";

export type Tab = "apps" | "people" | "ai" | "security" | "log";

const TABS: { id: Tab; label: string; href: string }[] = [
  { id: "apps", label: "Apps", href: "/" },
  { id: "people", label: "People", href: "/people" },
  { id: "ai", label: "AI key", href: "/ai" },
  { id: "security", label: "Security", href: "/security" },
  { id: "log", label: "Log", href: "/log" },
];

/** Messages a page may show after a change. Keyed, so the address never carries text into the page. */
export const DONE: Record<string, string> = {
  added: "Person added. Tick the apps they may open.",
  saved: "Saved. Cloudflare applies it at their next sign-in.",
  removed: "Person removed from every app.",
  connected: "App is on the console list. People ticked for it can now sign in.",
  key: "AI key saved.",
  keygone: "AI key removed.",
  prices: "Prices saved.",
  alerted: "Test message sent. Check Telegram.",
  alertfail: "Telegram did not take the test message. Check the bot token and chat id.",
  banon: "Auto-ban is on. The next check runs within 15 minutes.",
  banoff: "Auto-ban is off. Addresses already banned stay banned until their end date or until you unban them.",
  unbanned: "Address unbanned.",
};

export function page(p: { title: string; tab: Tab; body: Html; done?: string | null; owner: string }): Response {
  const done = p.done && DONE[p.done] ? Callout({ tone: "success", text: DONE[p.done] as string }) : "";
  const doc = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title} · Admin console</title>
<link rel="icon" href="/static/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/app.css">
<script src="/static/app.js" defer></script>
</head>
<body>
<header class="bar">
  <a class="brand" href="/"><img src="/static/logo.svg" alt="" width="24" height="24"> Admin console</a>
  <nav aria-label="Sections">${TABS.map(
    (t) => html`<a href="${t.href}"${t.id === p.tab ? html` aria-current="page"` : ""}>${t.label}</a>`,
  )}</nav>
  <span class="who" title="${p.owner}">${p.owner}</span>
  <a class="signout" href="/cdn-cgi/access/logout">Sign out</a>
</header>
<main>
  <h1>${p.title}</h1>
  ${done}
  ${p.body}
</main>
<dialog class="dialog" id="confirm" aria-labelledby="confirm-title">
  <h2 id="confirm-title"></h2>
  <p id="confirm-text"></p>
  <div class="row-end">
    <button class="btn btn-default btn-md" type="button" value="cancel">Cancel</button>
    <button class="btn btn-primary btn-md" type="button" value="ok" id="confirm-ok"></button>
  </div>
</dialog>
</body>
</html>`;
  return new Response(doc.text, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
    },
  });
}

export function errorCard(message: string, retry: string): Html {
  return Callout({
    tone: "error",
    text: `Could not load this from Cloudflare: ${message}`,
    action: html`<a class="btn btn-default btn-md" href="${retry}">Retry</a>`,
  });
}
