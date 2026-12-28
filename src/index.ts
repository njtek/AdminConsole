import { handleAi } from "./ai";
import { runChecks, sendTelegram } from "./alerts";
import { BanApi } from "./ban";
import { APPS, appById, CONSOLE_HOST } from "./apps";
import { AccessApi } from "./cf";
import { cleanEmail, dropPerson, getSetting, log, person, savePerson, setSetting, validEmail } from "./db";
import type { Env } from "./env";
import { ownerEmail } from "./env";
import { fetchTeamKeys, type KeyFetcher, verifyAccessToken } from "./jwt";
import { aiBody } from "./pages/ai";
import { appsBody } from "./pages/apps";
import { logBody } from "./pages/log";
import { peopleBody } from "./pages/people";
import { securityBody } from "./pages/security";
import { rangeOf } from "./security";
import { seal } from "./secret";
import { errorCard, page } from "./ui/layout";

export type Caller = { kind: "owner"; email: string } | { kind: "app"; app: string };

/** Who sent the request, from the token Cloudflare Access adds. Anyone else gets nothing. */
export async function identify(req: Request, env: Env, keys: KeyFetcher = fetchTeamKeys): Promise<Caller | null> {
  const owner = ownerEmail(env);
  if (!owner || !env.ACCESS_AUD) return null;
  const claims = await verifyAccessToken(req.headers.get("cf-access-jwt-assertion") ?? "", env.ACCESS_TEAM, env.ACCESS_AUD, keys);
  if (!claims) return null;
  if (claims.email && cleanEmail(claims.email) === owner) return { kind: "owner", email: owner };
  if (claims.common_name) {
    const app = await getSetting(env.DB, `service:${claims.common_name}`);
    if (app) return { kind: "app", app };
  }
  return null;
}

function redirect(to: string): Response {
  return new Response(null, { status: 303, headers: { location: to } });
}

function denied(status: number, text: string): Response {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** Forms must come from the console's own pages. */
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return origin === new URL(req.url).origin;
}

async function form(req: Request): Promise<FormData> {
  return req.formData();
}

function text(f: FormData, name: string): string {
  const v = f.get(name);
  return typeof v === "string" ? v.trim() : "";
}

async function post(req: Request, env: Env, path: string, owner: string, api: AccessApi, http: typeof fetch): Promise<Response> {
  const f = await form(req);

  if (path === "/security/autoban") {
    const on = f.get("on") === "1";
    await setSetting(env.DB, "autoban", on ? "on" : "off");
    await log(env.DB, `Auto-ban turned ${on ? "on" : "off"}`);
    return redirect(`/security?done=${on ? "banon" : "banoff"}`);
  }

  if (path === "/security/unban") {
    const id = text(f, "id");
    if (!/^[0-9a-f]{32}$/.test(id)) return redirect("/security");
    await new BanApi(env.CF_API_TOKEN, env.ACCOUNT_ID, env.DB, http).unban([id]);
    await log(env.DB, `Unbanned ${text(f, "ip").slice(0, 64)}`);
    return redirect("/security?done=unbanned");
  }

  if (path === "/security/test-alert") {
    try {
      await sendTelegram(env, "Test message from your admin console. Attack alerts will come here.", http);
      await log(env.DB, "Sent a test Telegram alert");
      return redirect("/security?done=alerted");
    } catch {
      return redirect("/security?done=alertfail");
    }
  }

  if (path === "/people/add") {
    const email = cleanEmail(text(f, "email"));
    if (!validEmail(email) || email === owner) return redirect("/people");
    const had = await person(env.DB, email);
    await savePerson(env.DB, {
      email,
      name: text(f, "name").slice(0, 100) || had?.name || "",
      note: had?.note ?? "",
      ai_allowed: had?.ai_allowed ?? 0,
      ai_cap_usd: had?.ai_cap_usd ?? null,
    });
    await log(env.DB, `Added ${email}`);
    return redirect("/people?done=added");
  }

  if (path === "/people/save") {
    const email = cleanEmail(text(f, "email"));
    const had = await person(env.DB, email);
    if (!had) return redirect("/people");
    const want = new Set(f.getAll("apps").map(String));
    const groups = await api.groupEmails();
    const changed: string[] = [];
    for (const app of APPS) {
      const g = groups.get(app.id);
      const has = g?.emails.includes(email) ?? false;
      const wants = want.has(app.id);
      if (has === wants) continue;
      const emails = (g?.emails ?? []).filter((e) => e !== email);
      if (wants) emails.push(email);
      await api.setEmails(app.id, emails, owner, g);
      changed.push(`${wants ? "+" : "-"}${app.name}`);
    }
    const capText = text(f, "cap");
    const cap = capText === "" ? null : Math.max(0, Number(capText));
    const ai = f.get("ai") === "1" ? 1 : 0;
    await savePerson(env.DB, { ...had, ai_allowed: ai, ai_cap_usd: Number.isFinite(cap) ? cap : had.ai_cap_usd });
    const aiNote = ai !== had.ai_allowed ? ` AI key ${ai ? "on" : "off"}` : "";
    await log(env.DB, `${email}: ${changed.join(" ") || "no app change"}${aiNote}${cap !== had.ai_cap_usd ? `, limit ${cap ?? "none"}` : ""}`);
    return redirect("/people?done=saved");
  }

  if (path === "/people/remove") {
    const email = cleanEmail(text(f, "email"));
    if (!email || email === owner) return redirect("/people");
    const groups = await api.groupEmails();
    for (const app of APPS) {
      const g = groups.get(app.id);
      if (g?.emails.includes(email)) await api.setEmails(app.id, g.emails.filter((e) => e !== email), owner, g);
    }
    await dropPerson(env.DB, email);
    await log(env.DB, `Removed ${email} from every app`);
    return redirect("/people?done=removed");
  }

  const connect = /^\/apps\/([a-z0-9-]+)\/connect$/.exec(path);
  if (connect) {
    const app = appById(connect[1] ?? "");
    if (!app) return redirect("/");
    const g = (await api.groupEmails()).get(app.id);
    const groupId = await api.setEmails(app.id, g?.emails ?? [], owner, g);
    await api.connect(app, groupId);
    await log(env.DB, `Put ${app.name} (${app.host}) on the console list`);
    return redirect("/?done=connected");
  }

  if (path === "/ai-key") {
    const provider = text(f, "provider");
    if (provider !== "anthropic" && provider !== "openai") return redirect("/ai");
    if (provider === "openai") {
      const base = text(f, "base");
      if (base && !base.startsWith("https://")) return redirect("/ai");
      if (base) await setSetting(env.DB, "openai_base", base);
    }
    const key = text(f, "key");
    if (key) await setSetting(env.DB, `key:${provider}`, await seal(key, env.KEY_SECRET));
    await log(env.DB, `Saved the ${provider} key settings`);
    return redirect("/ai?done=key");
  }

  if (path === "/ai-key/remove") {
    const provider = text(f, "provider");
    if (provider !== "anthropic" && provider !== "openai") return redirect("/ai");
    await setSetting(env.DB, `key:${provider}`, null);
    await log(env.DB, `Removed the ${provider} key`);
    return redirect("/ai?done=keygone");
  }

  if (path === "/ai-prices") {
    const out: Record<string, [number, number]> = {};
    for (const line of text(f, "prices").split("\n")) {
      const [model, i, o] = line.trim().split(/\s+/);
      if (model && Number.isFinite(Number(i)) && Number.isFinite(Number(o))) out[model] = [Number(i), Number(o)];
    }
    await setSetting(env.DB, "prices", JSON.stringify(out));
    await log(env.DB, "Saved AI prices");
    return redirect("/ai?done=prices");
  }

  if (path === "/ai-token") {
    const app = appById(text(f, "app"));
    if (!app || !app.usesAi) return redirect("/ai");
    const made = await api.makeServiceToken(app.id, CONSOLE_HOST);
    await setSetting(env.DB, `service:${made.client_id}`, app.id);
    await log(env.DB, `Made an app token for ${app.name}`);
    const body = await aiBody(env, { app: app.name, id: made.client_id, secret: made.client_secret });
    return page({ title: "AI key", tab: "ai", body, owner });
  }

  return denied(404, "Not found");
}

export interface Deps {
  keys: KeyFetcher;
  http: typeof fetch;
}

export async function handle(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  deps: Deps = { keys: fetchTeamKeys, http: fetch },
): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/static/")) return env.ASSETS.fetch(req);

    const caller = await identify(req, env, deps.keys);
    if (url.pathname.startsWith("/ai/")) {
      if (!caller) return denied(401, "Sign in through Cloudflare Access, or use an app token.");
      return handleAi(req, env, ctx, caller.kind === "app" ? caller.app : "console");
    }
    if (!caller || caller.kind !== "owner") return denied(403, "Only the owner can open the admin console.");

    const api = new AccessApi(env.CF_API_TOKEN, env.ACCOUNT_ID, deps.http);
    const done = url.searchParams.get("done");
    const owner = caller.email;
    try {
      if (req.method === "POST") {
        if (!sameOrigin(req)) return denied(403, "This form must be sent from the admin console.");
        return await post(req, env, url.pathname, owner, api, deps.http);
      }
      if (req.method !== "GET") return denied(405, "Method not allowed");
      switch (url.pathname) {
        case "/":
          return page({ title: "Apps", tab: "apps", body: await appsBody(env, api), done, owner });
        case "/people":
          return page({ title: "People", tab: "people", body: await peopleBody(env, api), done, owner });
        case "/ai":
          return page({ title: "AI key", tab: "ai", body: await aiBody(env), done, owner });
        case "/security": {
          const body = await securityBody(env, rangeOf(url.searchParams.get("range")), deps.http);
          return page({ title: "Security", tab: "security", body, done, owner });
        }
        case "/log":
          return page({ title: "Log", tab: "log", body: await logBody(env), done, owner });
        default:
          return denied(404, "Not found");
      }
    } catch (e) {
      const retry = req.method === "GET" ? url.pathname : "/";
      return page({ title: "Something went wrong", tab: "apps", body: errorCard((e as Error).message, retry), owner });
    }
}

export default {
  fetch: (req, env, ctx) => handle(req, env, ctx),
  // Every 15 minutes (wrangler.toml): copy refused sign-ins and send attack alerts.
  scheduled: (_event, env, ctx) => ctx.waitUntil(runChecks(env)),
} satisfies ExportedHandler<Env>;
