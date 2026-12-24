import { APPS } from "../apps";
import type { AccessApi } from "../cf";
import { monthSpend, people } from "../db";
import type { Env } from "../env";
import { ownerEmail } from "../env";
import { Button, Card, Checkbox, ConfirmForm, DataTable, EmptyState, Field, Toggle } from "../ui/components";
import { Html, html } from "../ui/html";
import { errorCard } from "../ui/layout";

export function usd(n: number): string {
  return `$${n.toFixed(n < 1 ? 3 : 2)}`;
}

export async function peopleBody(env: Env, api: AccessApi): Promise<Html> {
  let groups: Awaited<ReturnType<AccessApi["groupEmails"]>>;
  try {
    groups = await api.groupEmails();
  } catch (e) {
    return errorCard((e as Error).message, "/people");
  }
  const [list, spend] = await Promise.all([people(env.DB), monthSpend(env.DB)]);
  const owner = ownerEmail(env);
  const spent = new Map(spend.map((s) => [s.email, s.cost_usd]));

  const add = Card({
    title: "Add a person",
    text: "They sign in with this email. Cloudflare sends them a code, or they use Google.",
    body: html`<form method="post" action="/people/add" class="row-wrap">
      ${Field({ label: "Email", name: "email", type: "email", required: true, autocomplete: "email" })}
      ${Field({ label: "Name", name: "name" })}
      ${Button({ label: "Add person", variant: "primary", busy: "Adding…" })}
    </form>`,
  });

  const rows = list
    .filter((p) => p.email !== owner)
    .map((p, i) => {
      const form = `p${i}`;
      const apps = APPS.map((a) =>
        Checkbox({
          label: a.name,
          name: "apps",
          value: a.id,
          checked: groups.get(a.id)?.emails.includes(p.email) ?? false,
          form,
        }),
      );
      return [
        html`<form id="${form}" method="post" action="/people/save"><input type="hidden" name="email" value="${p.email}"></form>
          <span class="name" title="${p.email}">${p.name || p.email}</span>${p.name ? html`<br><span class="muted small">${p.email}</span>` : ""}`,
        html`<div class="checks">${apps}</div>`,
        html`${Toggle({ label: `${p.name || p.email} may use my AI key`, name: "ai", checked: !!p.ai_allowed, form, hideLabel: true })}
          ${Field({
            label: "Monthly limit, US$",
            name: "cap",
            type: "number",
            step: "0.5",
            min: "0",
            value: p.ai_cap_usd === null ? "" : String(p.ai_cap_usd),
            placeholder: "No limit",
            form,
            size: "sm",
          })}`,
        html`${usd(spent.get(p.email) ?? 0)}`,
        html`<div class="row">${Button({ label: "Save", form, size: "sm", variant: "primary" })}
          ${ConfirmForm({
            action: "/people/remove",
            label: "Remove",
            title: `Remove ${p.name || p.email}?`,
            text: "They lose every app and the AI key at their next sign-in. Their past AI use stays in the log.",
            confirm: "Remove person",
            hidden: { email: p.email },
            variant: "danger",
            size: "sm",
          })}</div>`,
      ];
    });

  const table = rows.length
    ? DataTable({
        caption: "People and the apps they may open",
        headers: ["Person", "Apps they may open", "Uses my AI key", "AI this month", ""],
        rows,
      })
    : EmptyState({ text: "Only you can open your apps so far." });

  const others = [...groups.entries()].flatMap(([app, g]) =>
    g.emails.filter((e) => e !== owner && !list.some((p) => p.email === e)).map((e) => `${e} (${app})`),
  );
  const strays = others.length
    ? html`<p class="muted">Also in Cloudflare's lists but not added here: ${others.join(", ")}. Add them above to manage them.</p>`
    : "";

  return html`${add}${Card({ title: "Who can open what", text: "You can always open every app.", body: html`${table}${strays}` })}`;
}
