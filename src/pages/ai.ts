import { APPS } from "../apps";
import { parsePrices } from "../ai";
import { getSetting, monthSpend, people } from "../db";
import type { Env } from "../env";
import { hint, unseal } from "../secret";
import { Button, Callout, Card, ConfirmForm, DataTable, Disclosure, EmptyState, Field, Select, TextArea } from "../ui/components";
import { Html, html } from "../ui/html";
import { usd } from "./people";

async function keyHint(env: Env, name: string): Promise<string> {
  const sealed = await getSetting(env.DB, name);
  if (!sealed) return "";
  try {
    return hint(await unseal(sealed, env.KEY_SECRET));
  } catch {
    return "saved, but it can't be read with this KEY_SECRET";
  }
}

export async function aiBody(env: Env, madeToken?: { app: string; id: string; secret: string }): Promise<Html> {
  const [anthropic, openai, base, priceText, spend, list] = await Promise.all([
    keyHint(env, "key:anthropic"),
    keyHint(env, "key:openai"),
    getSetting(env.DB, "openai_base"),
    getSetting(env.DB, "prices"),
    monthSpend(env.DB),
    people(env.DB),
  ]);
  const names = new Map(list.map((p) => [p.email, p.name]));
  const prices = parsePrices(priceText);

  const keyForm = (provider: "anthropic" | "openai", saved: string) =>
    html`<form method="post" action="/ai-key" class="stack">
      <input type="hidden" name="provider" value="${provider}">
      ${provider === "openai" ? Field({ label: "API address", name: "base", type: "url", value: base ?? "", placeholder: "https://api.openai.com/v1", hint: "Any OpenAI-compatible service. Must start with https://." }) : ""}
      ${Field({ label: saved ? `New key (saved key ends ${saved})` : "API key", name: "key", type: "password", autocomplete: "new-password", hint: "Kept encrypted here. Nobody sees it again, you included." })}
      <div class="row">${Button({ label: "Save key", variant: "primary" })}</div>
    </form>
    ${saved ? ConfirmForm({ action: "/ai-key/remove", label: "Remove key", title: "Remove this AI key?", text: "Apps lose AI for everyone using your key until you save a new one.", confirm: "Remove key", hidden: { provider }, variant: "danger", size: "sm" }) : ""}`;

  const token = madeToken
    ? Callout({
        tone: "warn",
        text: html`Token for ${madeToken.app} made. Copy both now: the secret is not shown again.<br>
          <code>CONSOLE_CLIENT_ID=${madeToken.id}</code><br><code>CONSOLE_CLIENT_SECRET=${madeToken.secret}</code><br>
          Put them in the app's server settings with <code>CONSOLE_URL=https://admin.njtek.uk</code>.`,
      })
    : "";

  const aiApps = APPS.filter((a) => a.usesAi);
  const usage = spend.length
    ? DataTable({
        caption: "Use of your AI key this month",
        headers: ["Person", "Calls", "Tokens in / out", "Cost"],
        rows: spend.map((s) => [
          html`${names.get(s.email) || s.email}`,
          html`${s.calls}`,
          html`${s.input_tokens.toLocaleString("en-IN")} / ${s.output_tokens.toLocaleString("en-IN")}`,
          html`${usd(s.cost_usd)}`,
        ]),
      })
    : EmptyState({ text: "Nobody has used your AI key this month." });

  return html`${token}
    ${Card({ title: "Anthropic key", text: "Used by apps that ask Claude.", body: keyForm("anthropic", anthropic) })}
    ${Card({
      title: "Other model key",
      text: "Optional. For apps set to an OpenAI-compatible model.",
      body: keyForm("openai", openai),
    })}
    ${Card({ title: "This month", text: "Months run on India time.", body: usage })}
    ${Card({
      title: "App tokens",
      text: "An app's server needs a token to use your key for its users. Make one per app.",
      body: html`<form method="post" action="/ai-token" class="row-wrap">
        ${Select({ label: "App", name: "app", options: aiApps.map((a) => ({ value: a.id, label: a.name })) })}
        ${Button({ label: "Make app token", busy: "Making…" })}
      </form>`,
    })}
    ${Disclosure({
      summary: "Prices used to count cost",
      body: html`<form method="post" action="/ai-prices" class="stack">
        ${TextArea({
          label: "One model per line: model id, input price, output price (US$ per million tokens)",
          name: "prices",
          value: Object.entries(prices)
            .map(([m, [i, o]]) => `${m} ${i} ${o}`)
            .join("\n"),
        })}
        <div class="row">${Button({ label: "Save prices" })}</div>
      </form>`,
    })}`;
}
