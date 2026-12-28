import { autobanOn } from "../alerts";
import { BAN_DAYS, BAN_MIN, BanApi } from "../ban";
import type { Env } from "../env";
import { PermissionError } from "../security";
import { Button, Callout, Card, ConfirmForm, DataTable, EmptyState, StatusPill, Toggle } from "../ui/components";
import { Html, html } from "../ui/html";

const NEED = "Account > Account Filter Lists > Edit and Zone > Zone WAF > Edit";

/** "in 6 days", with the full India time on hover. */
function until(at: string, now: Date): Html {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return html`No end`;
  const days = Math.max(0, Math.round((t - now.getTime()) / 86_400_000));
  const full = new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  return html`<span title="${full} India time">${days < 1 ? "today" : `in ${days} ${days === 1 ? "day" : "days"}`}</span>`;
}

export async function bansCard(env: Env, lastError: string | undefined, http: typeof fetch, now: Date): Promise<Html> {
  const on = await autobanOn(env.DB);
  const api = new BanApi(env.CF_API_TOKEN, env.ACCOUNT_ID, env.DB, http);
  const loaded = await api.bans().then(
    (list) => ({ ok: true as const, list }),
    (e: Error) => ({ ok: false as const, e }),
  );
  const perm = (!loaded.ok && loaded.e instanceof PermissionError) || /not authorized|permission|HTTP 403|Authentication error/i.test(lastError ?? "");
  const problem = perm
    ? Callout({ tone: "warn", text: `The Cloudflare token can't manage the ban list yet. Add "${NEED}" to the CLOUDFLARE_API_TOKEN.` })
    : !loaded.ok
      ? Callout({ tone: "error", text: `Could not load the ban list: ${loaded.e.message}` })
      : lastError
        ? Callout({ tone: "error", text: `Last auto-ban run failed: ${lastError}` })
        : "";
  const list = loaded.ok ? loaded.list : [];
  const table = list.length
    ? DataTable({
        caption: "Banned addresses",
        headers: ["Address", "Why", "Ends", ""],
        rows: list.map((b) => [
          html`<code>${b.ip}</code>`,
          html`${b.why}`,
          until(b.until, now),
          ConfirmForm({
            action: "/security/unban",
            label: "Unban",
            title: `Unban ${b.ip}?`,
            text: "Cloudflare stops blocking this address now. The console bans it again if it attacks again.",
            confirm: "Unban",
            hidden: { id: b.id, ip: b.ip },
            size: "sm",
          }),
        ]),
      })
    : EmptyState({ text: on ? "No addresses banned right now." : "Auto-ban is off." });

  return Card({
    title: "Banned addresses",
    text: `An address with ${BAN_MIN} or more blocked requests in one hour is blocked on every app for ${BAN_DAYS} days. Addresses that signed in to an app are never banned.`,
    aside: on ? StatusPill({ tone: "good", text: "On" }) : StatusPill({ tone: "muted", text: "Off" }),
    body: html`${problem}${table}
      <form method="post" action="/security/autoban" class="row">
        ${Toggle({ label: "Ban busy attackers", name: "on", checked: on })}
        ${Button({ label: "Save", size: "sm" })}
      </form>`,
  });
}
