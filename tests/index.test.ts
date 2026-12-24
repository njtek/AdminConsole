import { describe, expect, it } from "vitest";
import { APPS } from "../src/apps";
import { person, savePerson } from "../src/db";
import { handle } from "../src/index";
import { claims, ctx, fakeCloudflare, fakeEnv, OWNER, testKeys } from "./fakes";

describe("the console", async () => {
  const { fetcher, sign } = await testKeys();
  const ownerToken = await sign(claims({ email: OWNER }));

  function call(env: ReturnType<typeof fakeEnv>, http: typeof fetch, path: string, init: RequestInit = {}, token = ownerToken) {
    const headers = new Headers(init.headers);
    if (token) headers.set("cf-access-jwt-assertion", token);
    return handle(new Request(`https://admin.njtek.uk${path}`, { ...init, headers }), env, ctx, { keys: fetcher, http });
  }

  it("shows nothing to anyone but the owner", async () => {
    const env = fakeEnv();
    const cf = fakeCloudflare();
    expect((await call(env, cf.http, "/", {}, "")).status).toBe(403);
    expect((await call(env, cf.http, "/", {}, await sign(claims({ email: "other@x.com" })))).status).toBe(403);
    expect((await call({ ...env, ACCESS_AUD: "" }, cf.http, "/")).status).toBe(403);
    expect((await call(env, cf.http, "/")).status).toBe(200);
  });

  it("refuses forms from other sites", async () => {
    const env = fakeEnv();
    const res = await call(env, fakeCloudflare().http, "/people/add", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: new URLSearchParams({ email: "a@b.com" }),
    });
    expect(res.status).toBe(403);
    expect(await person(env.DB, "a@b.com")).toBeNull();
  });

  it("adds a person, ticks two apps and the AI key, then removes them", async () => {
    const env = fakeEnv();
    const cf = fakeCloudflare();
    const post = (path: string, body: URLSearchParams) =>
      call(env, cf.http, path, { method: "POST", headers: { origin: "https://admin.njtek.uk" }, body });

    expect((await post("/people/add", new URLSearchParams({ email: "Friend@X.com", name: "Friend" }))).status).toBe(303);
    const save = new URLSearchParams({ email: "friend@x.com", ai: "1", cap: "5" });
    save.append("apps", APPS[0]!.id);
    save.append("apps", APPS[1]!.id);
    expect((await post("/people/save", save)).status).toBe(303);

    const byName = (n: string) => cf.state.groups.find((g) => g.name === `app-${n}`);
    expect(JSON.stringify(byName(APPS[0]!.id)?.include)).toContain("friend@x.com");
    expect(JSON.stringify(byName(APPS[1]!.id)?.include)).toContain(OWNER);
    expect(byName(APPS[2]!.id)).toBeUndefined();
    expect(await person(env.DB, "friend@x.com")).toMatchObject({ ai_allowed: 1, ai_cap_usd: 5, name: "Friend" });

    const page = await (await call(env, cf.http, "/people")).text();
    expect(page).toContain("Friend");

    await post("/people/remove", new URLSearchParams({ email: "friend@x.com" }));
    expect(JSON.stringify(byName(APPS[0]!.id)?.include)).not.toContain("friend@x.com");
    expect(await person(env.DB, "friend@x.com")).toBeNull();
  });

  it("lets an app server with a known token use the AI path, and no one else", async () => {
    const env = fakeEnv();
    const cf = fakeCloudflare();
    const appToken = await sign(claims({ common_name: "cid.access" }));
    const ai = (token: string) =>
      call(env, cf.http, "/ai/anthropic/v1/messages", { method: "POST", headers: { "x-console-user": "z@z.com" }, body: "{}" }, token);
    expect((await ai(appToken)).status).toBe(401);
    await savePerson(env.DB, { email: "z@z.com", name: "", note: "", ai_allowed: 0, ai_cap_usd: null });
    const { setSetting } = await import("../src/db");
    await setSetting(env.DB, "service:cid.access", "rbireghelper");
    expect((await ai(appToken)).status).toBe(403); // known app, but this person is not ticked
    expect((await call(env, cf.http, "/people", {}, appToken)).status).toBe(403); // app tokens never see pages
  });
});
