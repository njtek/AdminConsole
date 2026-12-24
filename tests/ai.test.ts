import { afterEach, describe, expect, it, vi } from "vitest";
import { costOf, DEFAULT_PRICES, handleAi, mayUse, priceFor, readUsage, type Usage } from "../src/ai";
import { recordCall, savePerson, setSetting, spendOf } from "../src/db";
import { seal } from "../src/secret";
import { ctx, fakeEnv, OWNER } from "./fakes";

const fresh = (): Usage => ({ model: "", input: 0, output: 0 });

describe("usage and cost", () => {
  it("reads Anthropic usage, weighting cache tokens", () => {
    const u = fresh();
    readUsage({ model: "claude-opus-5-5", usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000 } }, u);
    expect(u).toEqual({ model: "claude-opus-5-5", input: 200, output: 50 });
    expect(costOf(u, DEFAULT_PRICES)).toBeCloseTo((200 * 4 + 50 * 20) / 1e6);
  });

  it("reads OpenAI-style usage and stream events", () => {
    const u = fresh();
    readUsage({ model: "gpt-x", usage: { prompt_tokens: 10, completion_tokens: 3 } }, u);
    expect(u).toEqual({ model: "gpt-x", input: 10, output: 3 });
    const s = fresh();
    readUsage({ type: "message_start", message: { model: "claude-haiku-5-5", usage: { input_tokens: 7, output_tokens: 1 } } }, s);
    readUsage({ type: "message_delta", usage: { output_tokens: 42 } }, s);
    expect(s).toEqual({ model: "claude-haiku-5-5", input: 7, output: 42 });
  });

  it("prices dated model ids and leaves unknown models at zero", () => {
    expect(priceFor(DEFAULT_PRICES, "claude-opus-5-5-20261101")).toEqual([4, 20]);
    expect(costOf({ model: "mystery", input: 1e6, output: 1e6 }, DEFAULT_PRICES)).toBe(0);
  });
});

describe("who may use the key", () => {
  it("always lets the owner in, others only when ticked and under their limit", async () => {
    const env = fakeEnv();
    expect(await mayUse(env, OWNER)).toBeNull();
    expect(await mayUse(env, "x@y.com")).toMatch(/may not use/);
    await savePerson(env.DB, { email: "x@y.com", name: "", note: "", ai_allowed: 1, ai_cap_usd: 1 });
    expect(await mayUse(env, "x@y.com")).toBeNull();
    await recordCall(env.DB, { email: "x@y.com", app: "r", model: "m", input_tokens: 0, output_tokens: 0, cost_usd: 1 });
    expect(await mayUse(env, "x@y.com")).toMatch(/limit/);
    expect(await mayUse(env, "")).toMatch(/who is asking/);
  });
});

describe("handleAi", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds the saved key, forwards to Anthropic and records the call", async () => {
    const env = fakeEnv();
    await setSetting(env.DB, "key:anthropic", await seal("sk-ant-real", env.KEY_SECRET));
    const seen: { url: string; key: string | null; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      seen.push({ url, key: h.get("x-api-key"), auth: h.get("authorization") });
      return Response.json({ model: "claude-opus-5-5", usage: { input_tokens: 1000, output_tokens: 100 } });
    });
    const waits: Promise<unknown>[] = [];
    const c = { ...ctx, waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext;
    const req = new Request("https://admin.njtek.uk/ai/anthropic/v1/messages", {
      method: "POST",
      headers: { "x-console-user": OWNER, "x-api-key": "caller-should-not-pass", "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: "claude-opus-5-5", messages: [] }),
    });
    const res = await handleAi(req, env, c, "rbireghelper");
    await Promise.all(waits);
    expect(res.status).toBe(200);
    expect(seen).toEqual([{ url: "https://api.anthropic.com/v1/messages", key: "sk-ant-real", auth: null }]);
    expect(await spendOf(env.DB, OWNER)).toBeCloseTo((1000 * 4 + 100 * 20) / 1e6);
  });

  it("refuses someone not ticked, without calling out", async () => {
    const env = fakeEnv();
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    const req = new Request("https://admin.njtek.uk/ai/anthropic/v1/messages", {
      method: "POST",
      headers: { "x-console-user": "someone@else.com" },
      body: "{}",
    });
    const res = await handleAi(req, env, ctx, "rbireghelper");
    expect(res.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
  });

  it("says so when no key is saved", async () => {
    const env = fakeEnv();
    const req = new Request("https://admin.njtek.uk/ai/openai/chat/completions", {
      method: "POST",
      headers: { "x-console-user": OWNER },
      body: "{}",
    });
    expect((await handleAi(req, env, ctx, "r")).status).toBe(503);
  });
});
