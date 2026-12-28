import { describe, expect, it } from "vitest";
import { isSpike, runChecks, SPIKE_MIN } from "../src/alerts";
import { getSetting, refusedSince } from "../src/db";
import { handle } from "../src/index";
import { when } from "../src/pages/security";
import { appName, rangeOf, SecurityApi, tally } from "../src/security";
import { claims, ctx, fakeEnv, OWNER, testKeys } from "./fakes";

const NOW = new Date("2026-12-28T07:00:00Z");

/** A fake Cloudflare analytics + Access log + Telegram. `graphErrors` makes GraphQL refuse like a missing permission. */
function fakeApis(o: { hourCount?: number; weekCount?: number; graphErrors?: string; refused?: number } = {}) {
  const sent: string[] = [];
  const calls: string[] = [];
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.hostname === "api.telegram.org") {
      sent.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/zones")) return Response.json({ success: true, result: [{ id: "zone-1" }] });
    if (url.pathname.endsWith("/graphql")) {
      if (o.graphErrors) return Response.json({ data: null, errors: [{ message: o.graphErrors }] });
      const q = JSON.parse(String(init?.body)).query as string;
      const zone = q.includes("week:")
        ? {
            now: [
              { count: o.hourCount ?? 0, dimensions: { key: "shubhvela.njtek.uk" } },
              { count: 0, dimensions: { key: "tutor.njtek.uk:443" } },
            ],
            week: [{ count: o.weekCount ?? 0 }],
          }
        : {
            total: [{ count: 120 }],
            hosts: [
              { count: 70, dimensions: { key: "rbireghelper.njtek.uk" } },
              { count: 40, dimensions: { key: "tutor.njtek.uk" } },
              { count: 10, dimensions: { key: "tutor.njtek.uk:80" } },
            ],
            countries: [{ count: 90, dimensions: { key: "US" } }],
            paths: [{ count: 20, dimensions: { key: "/wp-config.php" } }],
            events: [
              {
                datetime: "2026-12-28T06:55:00Z",
                action: "block",
                clientRequestHTTPHost: "shubhvela.njtek.uk",
                clientRequestPath: "/",
                clientCountryName: "FR",
                clientAsnDescription: "Contabo GmbH",
                clientIP: "203.0.113.9",
                description: "React - RCE - CVE:CVE-2025-55182",
              },
            ],
          };
      return Response.json({ data: { viewer: { zones: [zone] } }, errors: null });
    }
    if (url.pathname.endsWith("/access/logs/access_requests")) {
      const rows = Array.from({ length: o.refused ?? 0 }, (_, i) => ({
        ray_id: `ray${i}`,
        created_at: new Date(NOW.getTime() - (i + 1) * 60_000).toISOString(),
        app_name: "VakraX",
        app_domain: "vakrax.njtek.uk",
        user_email: "Stranger@Example.com",
        country: "us",
        ip_address: "198.51.100.1",
        allowed: false,
      }));
      rows.push({ ...rows[0]!, ray_id: "ok", allowed: true });
      return Response.json({ success: true, result: o.refused ? rows : [] });
    }
    return Response.json({ success: false, errors: [{ message: "no fake" }] }, { status: 404 });
  }) as typeof fetch;
  return { http, sent, calls };
}

describe("security data", () => {
  it("names apps by host, ports and case aside", () => {
    expect(appName("rbireghelper.njtek.uk")).toBe("RBIRegHelper");
    expect(appName("Tutor.njtek.uk:443")).toBe("TutorHelper");
    expect(appName("new.njtek.uk")).toBe("new.njtek.uk");
  });

  it("adds up the same key and sorts", () => {
    expect(tally([{ key: "a", count: 1 }, { key: "b", count: 5 }, { key: "a", count: 6 }])).toEqual([
      { key: "a", count: 7 },
      { key: "b", count: 5 },
    ]);
  });

  it("keeps the period to the three choices", () => {
    expect(rangeOf("30d")).toBe("30d");
    expect(rangeOf("1y")).toBe("7d");
    expect(rangeOf(null)).toBe("7d");
  });

  it("joins hosts of one app in the summary", async () => {
    const env = fakeEnv();
    const s = await new SecurityApi("t", "acc", env.DB, fakeApis().http).summary(new Date(NOW.getTime() - 86_400_000));
    expect(s.byApp).toEqual([
      { key: "RBIRegHelper", count: 70 },
      { key: "TutorHelper", count: 50 },
    ]);
    expect(s.events[0]?.network).toBe("Contabo GmbH");
  });

  it("copies refused sign-ins once and skips allowed ones", async () => {
    const env = fakeEnv();
    const api = new SecurityApi("t", "acc", env.DB, fakeApis({ refused: 3 }).http);
    expect(await api.saveRefusedSignIns(NOW)).toBe(3);
    expect(await api.saveRefusedSignIns(NOW)).toBe(0);
    const rows = await refusedSince(env.DB, new Date(NOW.getTime() - 3600_000));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ app: "VakraX", email: "stranger@example.com", country: "US" });
  });

  it("writes times as minutes ago with India time on hover", () => {
    const h = when("2026-12-28 06:55:00", NOW).text;
    expect(h).toContain("5 min ago");
    expect(h).toContain("India time");
  });
});

describe("alerts", () => {
  it("calls a spike only when it is big and well above usual", () => {
    expect(isSpike(SPIKE_MIN - 1, 0)).toBe(false);
    expect(isSpike(100, 30)).toBe(false);
    expect(isSpike(100, 5)).toBe(true);
  });

  it("sends one Telegram message per spike, then stays quiet", async () => {
    const env = { ...fakeEnv(), TELEGRAM_BOT_TOKEN: "bot", TELEGRAM_CHAT_ID: "42" };
    const apis = fakeApis({ hourCount: 200, weekCount: 168, refused: 6 });
    const first = await runChecks(env, NOW, apis.http);
    expect(first.sent).toEqual(["attacks", "signins"]);
    expect(apis.sent[0]).toContain("about 200");
    expect(apis.sent[0]).toContain("Shubhvela 200");
    const again = await runChecks(env, new Date(NOW.getTime() + 15 * 60_000), apis.http);
    expect(again.sent).toEqual([]);
    expect(apis.sent).toHaveLength(2);
  });

  it("sends nothing without Telegram, and keeps the reason when Cloudflare refuses", async () => {
    const env = fakeEnv();
    const apis = fakeApis({ hourCount: 500, graphErrors: "not authorized for that account" });
    const r = await runChecks(env, NOW, apis.http);
    expect(apis.sent).toEqual([]);
    expect(r.errors.join()).toContain("not authorized");
    expect(await getSetting(env.DB, "security:last_check")).toContain("not authorized");
  });
});

describe("the Security page", async () => {
  const { fetcher, sign } = await testKeys();
  const token = await sign(claims({ email: OWNER }));
  const open = (env: ReturnType<typeof fakeEnv>, http: typeof fetch, path: string, init: RequestInit = {}) =>
    handle(new Request(`https://admin.njtek.uk${path}`, { ...init, headers: { "cf-access-jwt-assertion": token, ...init.headers } }), env, ctx, {
      keys: fetcher,
      http,
    });

  it("shows attacks by app and the latest blocked request", async () => {
    const res = await open(fakeEnv(), fakeApis().http, "/security?range=24h");
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toContain("About 120");
    expect(body).toContain("RBIRegHelper");
    expect(body).toContain("React - RCE");
    expect(body).toContain('href="/security?range=24h" aria-current="page"');
  });

  it("says which permission to add when the token can't read analytics", async () => {
    const body = await (await open(fakeEnv(), fakeApis({ graphErrors: "not authorized" }).http, "/security")).text();
    expect(body).toContain("Zone &gt; Analytics &gt; Read");
  });

  it("sends a test message only when Telegram is set up", async () => {
    const post = { method: "POST", headers: { origin: "https://admin.njtek.uk" }, body: new URLSearchParams() };
    const off = await open(fakeEnv(), fakeApis().http, "/security/test-alert", post);
    expect(off.headers.get("location")).toBe("/security?done=alertfail");
    const apis = fakeApis();
    const on = await open({ ...fakeEnv(), TELEGRAM_BOT_TOKEN: "bot", TELEGRAM_CHAT_ID: "42" }, apis.http, "/security/test-alert", post);
    expect(on.headers.get("location")).toBe("/security?done=alerted");
    expect(apis.sent).toHaveLength(1);
  });
});

describe("the Alerts card", async () => {
  const { fetcher, sign } = await testKeys();
  const token = await sign(claims({ email: OWNER }));
  it("shows the Telegram setup steps while the secrets are missing", async () => {
    const req = new Request("https://admin.njtek.uk/security", { headers: { "cf-access-jwt-assertion": token } });
    const off = await (await handle(req, fakeEnv(), ctx, { keys: fetcher, http: fakeApis().http })).text();
    expect(off).toContain("@BotFather");
    expect(off).toContain("ADMIN_TELEGRAM_CHAT_ID");
    const on = await (await handle(req.clone(), { ...fakeEnv(), TELEGRAM_BOT_TOKEN: "b", TELEGRAM_CHAT_ID: "1" }, ctx, { keys: fetcher, http: fakeApis().http })).text();
    expect(on).not.toContain("@BotFather");
    expect(on).toContain("Send test message");
  });
});
