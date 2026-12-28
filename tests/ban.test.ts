import { describe, expect, it } from "vitest";
import { runChecks } from "../src/alerts";
import { BAN_MIN, banComment, BanApi, expired, LIST_NAME, parseBan, RULE_NAME } from "../src/ban";
import { getSetting, setSetting } from "../src/db";
import { handle } from "../src/index";
import { claims, ctx, fakeEnv, OWNER, testKeys } from "./fakes";

const NOW = new Date("2026-12-28T08:00:00Z");

/** Fake Cloudflare: IP lists, the custom-rules entrypoint, GraphQL and the Access log. */
function fakeCf(o: { ruleset?: { id: string; rules: { description: string }[] } | null; items?: { id: string; ip: string; comment: string }[] } = {}) {
  const state = {
    lists: [] as { id: string; name: string }[],
    items: [...(o.items ?? [])],
    ruleset: o.ruleset === undefined ? null : o.ruleset,
    calls: [] as string[],
  };
  if (o.items) state.lists.push({ id: "list1", name: LIST_NAME });
  let n = 0;
  const ok = (result: unknown) => Response.json({ success: true, result });
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const p = url.pathname.replace("/client/v4", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push(`${method} ${p}`);
    if (p === "/zones") return ok([{ id: "zone-1" }]);
    if (p.endsWith("/rules/lists") && method === "GET") return ok(state.lists);
    if (p.endsWith("/rules/lists") && method === "POST") {
      const l = { id: "list1", name: body.name };
      state.lists.push(l);
      return ok(l);
    }
    if (p.endsWith("/items") && method === "GET") return ok(state.items);
    if (p.endsWith("/items") && method === "POST") {
      for (const i of body) state.items.push({ id: `i${++n}`, ...i });
      return ok({ operation_id: "op" });
    }
    if (p.endsWith("/items") && method === "DELETE") {
      const gone = new Set(body.items.map((i: { id: string }) => i.id));
      state.items = state.items.filter((i) => !gone.has(i.id));
      return ok({ operation_id: "op" });
    }
    if (p.endsWith("/entrypoint") && method === "GET") {
      return state.ruleset ? ok(state.ruleset) : Response.json({ success: false, errors: [{ message: "could not find entrypoint ruleset" }] }, { status: 404 });
    }
    if (p.endsWith("/entrypoint") && method === "PUT") {
      state.ruleset = { id: "rs1", rules: body.rules };
      return ok(state.ruleset);
    }
    if (/\/rulesets\/[^/]+\/rules$/.test(p) && method === "POST") {
      state.ruleset!.rules.push(body);
      return ok(state.ruleset);
    }
    if (p === "/graphql") {
      const q = JSON.parse(String(init?.body)).query as string;
      const zone = q.includes("ips:")
        ? { ips: [{ count: 60, dimensions: { key: "203.0.113.9" } }, { count: 40, dimensions: { key: "59.152.121.36" } }, { count: BAN_MIN - 1, dimensions: { key: "198.51.100.7" } }] }
        : q.includes("week:")
          ? { now: [], week: [{ count: 0 }] }
          : { total: [{ count: 0 }], hosts: [], countries: [], paths: [], events: [{ clientIP: "203.0.113.9", clientRequestHTTPHost: "shubhvela.njtek.uk", action: "block" }] };
      return Response.json({ data: { viewer: { zones: [zone] } }, errors: null });
    }
    if (p.endsWith("/access/logs/access_requests")) {
      return ok([{ ray_id: "r1", created_at: NOW.toISOString(), ip_address: "59.152.121.36", allowed: true }]);
    }
    return Response.json({ success: false, errors: [{ message: `no fake for ${method} ${p}` }] }, { status: 404 });
  }) as typeof fetch;
  return { http, state };
}

describe("ban comments", () => {
  it("round-trips the end time and reason", () => {
    const b = parseBan({ id: "x", ip: "1.2.3.4", comment: banComment(new Date("2027-01-04T08:00:00Z"), "60 blocked") });
    expect(b).toMatchObject({ ip: "1.2.3.4", until: "2027-01-04T08:00:00.000Z", why: "60 blocked" });
    expect(expired(b, NOW)).toBe(false);
    expect(expired(b, new Date("2027-01-05T00:00:00Z"))).toBe(true);
    expect(expired(parseBan({ id: "y", comment: "added by hand" }), NOW)).toBe(false);
  });
});

describe("auto-ban run", () => {
  it("makes its list and rule, bans busy attackers, skips signed-in and quiet addresses", async () => {
    const env = fakeEnv();
    const cf = fakeCf();
    const r = await runChecks(env, NOW, cf.http);
    expect(r.errors).toEqual([]);
    expect(r.banned).toEqual(["203.0.113.9"]);
    expect(cf.state.lists.map((l) => l.name)).toEqual([LIST_NAME]);
    expect(cf.state.ruleset?.rules).toEqual([expect.objectContaining({ description: RULE_NAME, action: "block", expression: `ip.src in $${LIST_NAME}` })]);
    expect(cf.state.items[0]?.comment).toContain("on Shubhvela");
    // A second run bans nobody new and adds no second rule.
    const again = await runChecks(env, new Date(NOW.getTime() + 15 * 60_000), cf.http);
    expect(again.banned).toEqual([]);
    expect(cf.state.ruleset?.rules).toHaveLength(1);
  });

  it("adds its rule next to other rules without touching them, and frees expired bans", async () => {
    const env = fakeEnv();
    const cf = fakeCf({
      ruleset: { id: "rs1", rules: [{ description: "Owner rule" }] },
      items: [{ id: "old", ip: "192.0.2.1", comment: banComment(new Date("2026-12-27T00:00:00Z"), "old") }],
    });
    await new BanApi("t", "acc", env.DB, cf.http).run(NOW);
    expect(cf.state.ruleset?.rules.map((r) => r.description)).toEqual(["Owner rule", RULE_NAME]);
    expect(cf.state.items.map((i) => i.ip)).toEqual(["203.0.113.9"]);
  });

  it("does nothing while switched off", async () => {
    const env = fakeEnv();
    await setSetting(env.DB, "autoban", "off");
    const cf = fakeCf();
    const r = await runChecks(env, NOW, cf.http);
    expect(r.banned).toEqual([]);
    expect(cf.state.calls.some((c) => c.includes("/rules/lists"))).toBe(false);
  });
});

describe("ban controls on the Security tab", async () => {
  const { fetcher, sign } = await testKeys();
  const token = await sign(claims({ email: OWNER }));
  const post = (env: ReturnType<typeof fakeEnv>, http: typeof fetch, path: string, body: Record<string, string>) =>
    handle(
      new Request(`https://admin.njtek.uk${path}`, {
        method: "POST",
        headers: { "cf-access-jwt-assertion": token, origin: "https://admin.njtek.uk" },
        body: new URLSearchParams(body),
      }),
      env,
      ctx,
      { keys: fetcher, http },
    );

  it("lists bans with an Unban button, and unbans one", async () => {
    const env = fakeEnv();
    const id = "0123456789abcdef0123456789abcdef";
    const cf = fakeCf({ items: [{ id, ip: "203.0.113.9", comment: banComment(new Date("2027-01-04T08:00:00Z"), "60 blocked") }] });
    const page = await (await handle(new Request("https://admin.njtek.uk/security", { headers: { "cf-access-jwt-assertion": token } }), env, ctx, { keys: fetcher, http: cf.http })).text();
    expect(page).toContain("203.0.113.9");
    expect(page).toContain("Unban");
    const res = await post(env, cf.http, "/security/unban", { id, ip: "203.0.113.9" });
    expect(res.headers.get("location")).toBe("/security?done=unbanned");
    expect(cf.state.items).toEqual([]);
  });

  it("turns auto-ban off and on", async () => {
    const env = fakeEnv();
    await post(env, fakeCf().http, "/security/autoban", {});
    expect(await getSetting(env.DB, "autoban")).toBe("off");
    await post(env, fakeCf().http, "/security/autoban", { on: "1" });
    expect(await getSetting(env.DB, "autoban")).toBe("on");
  });
});
