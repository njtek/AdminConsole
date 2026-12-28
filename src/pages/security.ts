import { getSetting, refusedSince } from "../db";
import type { Env } from "../env";
import { QUIET_HOURS, SIGNIN_MIN, SPIKE_MIN, SPIKE_TIMES, telegramReady } from "../alerts";
import { appName, type Count, PermissionError, RANGES, type Range, SecurityApi, type Summary } from "../security";
import { Button, Callout, Card, Clip, DataTable, EmptyState, LinkButton, Segmented, Stat, StatusPill, Steps } from "../ui/components";
import { Html, html } from "../ui/html";
import { bansCard } from "./bans";

const ACTION: Record<string, string> = { block: "Blocked", connection_close: "Blocked", force_connection_close: "Blocked" };

/** "5 min ago", with the full India time for the hover text. */
export function when(at: string, now: Date): Html {
  const t = Date.parse(at.includes("T") ? at : `${at.replace(" ", "T")}Z`);
  if (!Number.isFinite(t)) return html`${at}`;
  const min = Math.max(0, Math.round((now.getTime() - t) / 60_000));
  const ago = min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
  const full = new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  return html`<span title="${full} India time">${ago}</span>`;
}

function n(x: number): string {
  return Math.round(x).toLocaleString("en-IN");
}

function countTable(caption: string, head: string, rows: Count[], clip = false): Html {
  if (!rows.length) return EmptyState({ text: "None in this period." });
  return DataTable({
    caption,
    headers: [head, "Requests"],
    rows: rows.map((r) => [clip ? Clip({ text: r.key || "(none)" }) : html`${r.key || "Unknown"}`, html`${n(r.count)}`]),
  });
}

function topOf(values: string[], limit = 8): Count[] {
  const m = new Map<string, number>();
  for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}

function attackCards(s: Summary, now: Date): Html {
  const sample = s.events.length;
  const byApp = s.byApp.length
    ? DataTable({
        caption: "Blocked requests by app",
        headers: ["App", "Requests", "Share"],
        rows: s.byApp.map((a) => [html`${a.key}`, html`${n(a.count)}`, html`${s.total ? Math.round((100 * a.count) / s.total) : 0}%`]),
      })
    : EmptyState({ text: "Nothing blocked in this period." });
  const latest = sample
    ? DataTable({
        caption: "Latest blocked requests",
        headers: ["When", "App", "From", "What it tried"],
        rows: s.events.slice(0, 25).map((e) => [
          when(e.at, now),
          html`${appName(e.host)}`,
          Clip({ text: `${e.country} · ${e.network || e.ip}`, width: "sm" }),
          html`${Clip({ text: e.rule || ACTION[e.action] || e.action })}<br><span class="muted small">${Clip({ text: e.path || "/" })}</span>`,
        ]),
      })
    : EmptyState({ text: "Nothing blocked in this period." });
  return html`
    ${Card({ title: "By app", text: "Requests Cloudflare blocked or challenged before they reached the app.", body: byApp })}
    ${Card({
      title: "Where they came from",
      text: sample ? `Networks and addresses come from a sample of ${sample} blocked requests.` : undefined,
      body: html`<div class="split">
        <div><h3>Countries</h3>${countTable("Top countries", "Country", s.countries)}</div>
        <div><h3>Networks</h3>${countTable("Top networks", "Network", topOf(s.events.map((e) => e.network)))}</div>
        <div><h3>Addresses</h3>${countTable("Top addresses", "Address", topOf(s.events.map((e) => e.ip)))}</div>
      </div>`,
    })}
    ${Card({
      title: "What they tried",
      body: html`<div class="split">
        <div><h3>Attack types (sample)</h3>${countTable("Top attack types", "Cloudflare rule", topOf(s.events.map((e) => e.rule)), true)}</div>
        <div><h3>Addresses tried</h3>${countTable("Top paths", "Path", s.paths, true)}</div>
      </div>`,
    })}
    ${Card({ title: "Latest blocked", text: "Newest first, from Cloudflare's sample.", body: latest })}`;
}

function permissionCard(what: string, need: string): Html {
  return Callout({
    tone: "warn",
    text: `The Cloudflare token can't read ${what} yet. Add "${need}" to the CLOUDFLARE_API_TOKEN, then reload.`,
    action: LinkButton({ label: "Retry", href: "/security" }),
  });
}

export async function securityBody(env: Env, range: Range, http: typeof fetch = fetch, now: Date = new Date()): Promise<Html> {
  const r = RANGES.find((x) => x.id === range) ?? RANGES[1]!;
  const since = new Date(now.getTime() - r.hours * 3600_000);
  const api = new SecurityApi(env.CF_API_TOKEN, env.ACCOUNT_ID, env.DB, http);
  const [summary, refused, lastCheck] = await Promise.all([
    api.summary(since).then(
      (s) => ({ ok: true as const, s }),
      (e: Error) => ({ ok: false as const, e }),
    ),
    refusedSince(env.DB, since),
    getSetting(env.DB, "security:last_check"),
  ]);
  const check = lastCheck ? (JSON.parse(lastCheck) as { at: string; errors: string[] }) : null;

  const picker = Segmented({
    label: "Period",
    options: RANGES.map((x) => ({ label: `Last ${x.label}`, href: `/security?range=${x.id}`, current: x.id === r.id })),
  });
  const stats = html`<div class="stats">
    ${Stat({ label: "Attacks blocked", value: summary.ok ? `About ${n(summary.s.total)}` : "Not available", note: "Cloudflare's sampled count" })}
    ${Stat({ label: "Sign-ins refused", value: n(refused.length), note: "People Access kept out" })}
    ${Stat({ label: "Telegram alerts", value: telegramReady(env) ? "On" : "Off" })}
  </div>`;

  const attacks = summary.ok
    ? attackCards(summary.s, now)
    : summary.e instanceof PermissionError
      ? permissionCard("security events", "Zone > Analytics > Read on njtek.uk")
      : Callout({ tone: "error", text: `Could not load attacks from Cloudflare: ${summary.e.message}`, action: LinkButton({ label: "Retry", href: `/security?range=${r.id}` }) });

  const signinErr = check?.errors.find((e) => e.startsWith("sign-in log"));
  const signins = Card({
    title: "Refused sign-ins",
    text: "Someone tried to open an app and Cloudflare Access said no. Copied here every 15 minutes, kept 90 days.",
    body: html`${signinErr ? (/not authorized|permission|HTTP 403/i.test(signinErr) ? permissionCard("the sign-in log", "Account > Access: Audit Logs > Read") : Callout({ tone: "error", text: `Last copy failed: ${signinErr}` })) : ""}${
      refused.length
        ? DataTable({
            caption: "Refused sign-ins",
            headers: ["When", "App", "Email", "From"],
            rows: refused.map((x) => [when(x.at, now), html`${x.app || x.host}`, Clip({ text: x.email || "(no email)", width: "sm" }), html`${x.country} ${x.ip}`]),
          })
        : EmptyState({ text: "No refused sign-ins in this period." })
    }`,
  });

  const alerts = Card({
    title: "Alerts",
    text: `A Telegram message when one hour has at least ${SPIKE_MIN} blocked requests and ${SPIKE_TIMES} times the usual hour, or ${SIGNIN_MIN} refused sign-ins. At most one of each every ${QUIET_HOURS} hours.`,
    aside: telegramReady(env) ? StatusPill({ tone: "good", text: "On" }) : StatusPill({ tone: "muted", text: "Off" }),
    body: telegramReady(env)
      ? html`<p class="muted">${check ? html`Last check ${when(check.at, now)}.` : "The first check runs within 15 minutes."}</p>
          <form method="post" action="/security/test-alert">${Button({ label: "Send test message", variant: "primary", busy: "Sending…" })}</form>`
      : html`<p class="muted">Off until the console has its own Telegram bot. To set it up:</p>${Steps({
          label: "Set up Telegram alerts",
          items: [
            html`In Telegram, open <strong>@BotFather</strong>, send <code>/newbot</code> and follow the prompts. Copy the bot token it gives you.`,
            "Send any message to your new bot, so it is allowed to write to you.",
            html`Open <strong>@userinfobot</strong> and send it any message. It replies with your chat id.`,
            html`In GitHub, open njtek/AdminConsole, then Settings, Secrets and variables, Actions. Add the repository secrets <code>ADMIN_TELEGRAM_BOT_TOKEN</code> (the bot token) and <code>ADMIN_TELEGRAM_CHAT_ID</code> (your chat id).`,
            "In the same repo, open Actions, then deploy, then Run workflow.",
            "Come back here. This card shows On and a button to send a test message.",
          ],
        })}`,
  });

  const bans = await bansCard(env, check?.errors.find((e) => e.startsWith("auto-ban"))?.slice(10), http, now);

  return html`<p class="lead">Attack attempts on your apps under njtek.uk. Cloudflare stops them before they reach the apps; this page shows what it stopped.</p>
    ${picker}${stats}${attacks}${bans}${signins}${alerts}
    <p class="muted small">Counts cover njtek.uk addresses only. Visits to workers.dev or onrender.com addresses skip Cloudflare's checks and are not counted.</p>`;
}
