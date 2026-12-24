/**
 * The shared AI key, used by app servers through the console:
 *   /ai/anthropic/<path>  -> https://api.anthropic.com/<path>          (Anthropic SDK: base_url = .../ai/anthropic)
 *   /ai/openai/<path>     -> <OpenAI-compatible address>/<path>          (base_url = .../ai/openai)
 * The caller is an app server holding a Cloudflare Access service token, and names the person it acts for in
 * the X-Console-User header. The console checks that person may use the key and is under their monthly limit,
 * adds the key, and records the tokens and cost. The key never leaves the console.
 */

import type { Env } from "./env";
import { ownerEmail } from "./env";
import { cleanEmail, getSetting, person, recordCall, spendOf } from "./db";
import { unseal } from "./secret";

export const USER_HEADER = "x-console-user";

/** US dollars per million tokens (input, output). Same as RBIRegHelper's list; the AI page can override them. */
export const DEFAULT_PRICES: Record<string, [number, number]> = {
  "claude-fable-5-2": [8, 40],
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-opus-5": [5, 25],
  "claude-sonnet-5": [2, 10],
};

export type Prices = Record<string, [number, number]>;

export function parsePrices(text: string | null): Prices {
  const out: Prices = { ...DEFAULT_PRICES };
  if (!text) return out;
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    for (const [model, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && n >= 0)) {
        out[model] = [v[0] as number, v[1] as number];
      }
    }
  } catch {
    /* keep the defaults */
  }
  return out;
}

/** The price for a model id, also matching dated ids such as claude-opus-5-5-20261101. */
export function priceFor(prices: Prices, model: string): [number, number] | null {
  if (prices[model]) return prices[model];
  const base = Object.keys(prices)
    .filter((m) => model.startsWith(`${m}-`))
    .sort((a, b) => b.length - a.length)[0];
  return base ? (prices[base] ?? null) : null;
}

export interface Usage {
  model: string;
  input: number; // input tokens, cache reads and writes weighted to input price
  output: number;
}

/** Usage from an Anthropic or OpenAI-style response body or stream event. */
export function readUsage(obj: unknown, into: Usage): void {
  if (!obj || typeof obj !== "object") return;
  const o = obj as Record<string, unknown>;
  const msg = (o.message as Record<string, unknown> | undefined) ?? o;
  if (typeof msg.model === "string" && msg.model) into.model = msg.model;
  const u = (msg.usage ?? o.usage) as Record<string, number> | undefined;
  if (!u || typeof u !== "object") return;
  const n = (k: string) => (typeof u[k] === "number" ? u[k] : 0);
  if ("input_tokens" in u || "cache_read_input_tokens" in u) {
    const input = n("input_tokens") + 1.25 * n("cache_creation_input_tokens") + 0.1 * n("cache_read_input_tokens");
    if (input > 0) into.input = input;
  }
  if ("output_tokens" in u) into.output = Math.max(into.output, n("output_tokens"));
  if ("prompt_tokens" in u) into.input = n("prompt_tokens");
  if ("completion_tokens" in u) into.output = n("completion_tokens");
}

export function costOf(usage: Usage, prices: Prices): number {
  const p = priceFor(prices, usage.model);
  if (!p) return 0;
  return (usage.input * p[0] + usage.output * p[1]) / 1_000_000;
}

function aiError(status: number, message: string): Response {
  return Response.json({ type: "error", error: { type: "permission_error", message } }, { status });
}

/** Whether this person may use the shared key now; a reason when not. */
export async function mayUse(env: Env, email: string): Promise<string | null> {
  if (!email) return "The app did not say who is asking.";
  if (email === ownerEmail(env)) return null;
  const p = await person(env.DB, email);
  if (!p || !p.ai_allowed) return "This person may not use the owner's AI key. Add your own key in the app.";
  if (p.ai_cap_usd !== null && (await spendOf(env.DB, email)) >= p.ai_cap_usd) {
    return "This month's limit on the owner's AI key is used up.";
  }
  return null;
}

async function target(env: Env, provider: string, rest: string): Promise<{ url: string; key: string } | null> {
  if (provider === "anthropic") {
    const sealed = await getSetting(env.DB, "key:anthropic");
    return sealed ? { url: `https://api.anthropic.com/${rest}`, key: await unseal(sealed, env.KEY_SECRET) } : null;
  }
  if (provider === "openai") {
    const sealed = await getSetting(env.DB, "key:openai");
    const base = await getSetting(env.DB, "openai_base");
    if (!sealed || !base?.startsWith("https://")) return null;
    return { url: `${base.replace(/\/+$/, "")}/${rest}`, key: await unseal(sealed, env.KEY_SECRET) };
  }
  return null;
}

const PASS_HEADERS = ["content-type", "accept", "anthropic-version", "anthropic-beta"];

/** Watch an event stream go by and record its usage once it ends. */
async function readStream(stream: ReadableStream<Uint8Array>, usage: Usage): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        readUsage(JSON.parse(data), usage);
      } catch {
        /* not JSON */
      }
    }
  }
}

export async function handleAi(req: Request, env: Env, ctx: ExecutionContext, app: string): Promise<Response> {
  const url = new URL(req.url);
  const m = /^\/ai\/(anthropic|openai)\/(.+)$/.exec(url.pathname);
  if (!m) return aiError(404, "Unknown AI path.");
  if (req.method !== "POST" && req.method !== "GET") return aiError(405, "Only GET and POST.");
  const [, provider, rest] = m as unknown as [string, string, string];
  if (rest.includes("..")) return aiError(400, "Bad path.");
  const email = cleanEmail(req.headers.get(USER_HEADER) ?? "");
  const refused = await mayUse(env, email);
  if (refused) return aiError(403, refused);
  const to = await target(env, provider, rest + url.search);
  if (!to) return aiError(503, "The owner has not saved this AI key in the console yet.");

  const body = req.method === "POST" ? await req.text() : undefined;
  if (body && body.length > 10_000_000) return aiError(413, "Request too large.");
  const headers = new Headers();
  for (const h of PASS_HEADERS) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (provider === "anthropic") headers.set("x-api-key", to.key);
  else headers.set("authorization", `Bearer ${to.key}`);

  const upstream = await fetch(to.url, { method: req.method, headers, body, redirect: "manual" });
  const out = new Headers();
  for (const h of ["content-type", "request-id", "retry-after", "x-request-id"]) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  if (req.method !== "POST" || !upstream.ok || !upstream.body) {
    return new Response(upstream.body, { status: upstream.status, headers: out });
  }

  const usage: Usage = { model: "", input: 0, output: 0 };
  try {
    const sent = JSON.parse(body ?? "{}") as { model?: string };
    usage.model = sent.model ?? "";
  } catch {
    /* body is not JSON */
  }
  const save = async () => {
    const prices = parsePrices(await getSetting(env.DB, "prices"));
    await recordCall(env.DB, {
      email,
      app,
      model: usage.model,
      input_tokens: Math.round(usage.input),
      output_tokens: Math.round(usage.output),
      cost_usd: costOf(usage, prices),
    });
  };
  if ((upstream.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const [toCaller, toMeter] = upstream.body.tee();
    ctx.waitUntil(readStream(toMeter, usage).then(save));
    return new Response(toCaller, { status: upstream.status, headers: out });
  }
  const text = await upstream.text();
  try {
    readUsage(JSON.parse(text), usage);
  } catch {
    /* not JSON */
  }
  ctx.waitUntil(save());
  return new Response(text, { status: upstream.status, headers: out });
}
