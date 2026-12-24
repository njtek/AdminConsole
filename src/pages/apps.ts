import { APPS } from "../apps";
import { AccessApi } from "../cf";
import type { Env } from "../env";
import { Card, ConfirmForm, LinkButton, StatusPill } from "../ui/components";
import { html } from "../ui/html";
import { errorCard } from "../ui/layout";

export async function appsBody(env: Env, api: AccessApi) {
  let groups: Awaited<ReturnType<AccessApi["groupEmails"]>>;
  let managed: Map<string, boolean>;
  try {
    [groups, managed] = await Promise.all([api.groupEmails(), api.managedHosts(APPS.map((a) => a.host))]);
  } catch (e) {
    return errorCard((e as Error).message, "/");
  }
  const owner = env.ADMIN_EMAIL.trim().toLowerCase();
  const cards = APPS.map((app) => {
    const people = (groups.get(app.id)?.emails ?? []).filter((e) => e !== owner).length;
    const on = managed.get(app.host) ?? false;
    const status = on
      ? StatusPill({ tone: "good", text: "On console list" })
      : StatusPill({ tone: "warn", text: "Not on console list" });
    const action = on
      ? ""
      : ConfirmForm({
          action: `/apps/${app.id}/connect`,
          label: "Put on console list",
          title: `Put ${app.name} on the console list?`,
          text:
            `Cloudflare will ask everyone who opens ${app.host} to sign in. You, and people ticked for ` +
            `${app.name} on the People page, get in. Rules already on the app stay as they are.`,
          confirm: "Put on list",
          size: "md",
        });
    return Card({
      title: app.name,
      text: app.host,
      aside: status,
      body: html`<p class="muted">${people === 0 ? "Only you" : `You and ${people} ${people === 1 ? "person" : "people"}`}</p>
        <div class="row">${LinkButton({ label: `Open ${app.name}`, href: `https://${app.host}/`, variant: "primary", external: true })}${action}</div>`,
    });
  });
  return html`<p class="lead">Open any app with your one sign-in. Who else may open each one is set on the People page.</p>
    <div class="grid">${cards}</div>`;
}
