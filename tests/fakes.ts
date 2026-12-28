// Test stand-ins: a D1 database on Node's built-in SQLite, Access tokens signed with a test key, and a fake
// Cloudflare API. Nothing here reaches the network or spends money.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../src/env";
import type { KeyFetcher } from "../src/jwt";

type Row = Record<string, unknown>;

class Stmt {
  private args: unknown[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string,
  ) {}
  bind(...args: unknown[]) {
    this.args = args;
    return this;
  }
  async all<T = Row>() {
    return { results: this.db.prepare(this.sql).all(...(this.args as never[])) as T[] };
  }
  async first<T = Row>() {
    return (this.db.prepare(this.sql).get(...(this.args as never[])) as T | undefined) ?? null;
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...(this.args as never[]));
    return { success: true, meta: { changes: Number(r.changes) } };
  }
}

export function fakeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(file, dir), "utf8"));
  return { prepare: (sql: string) => new Stmt(db, sql) } as unknown as D1Database;
}

export const OWNER = "owner@example.com";

export function fakeEnv(db: D1Database = fakeD1()): Env {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    ACCESS_TEAM: "team",
    ACCESS_AUD: "aud-1",
    ACCOUNT_ID: "acc",
    ADMIN_EMAIL: OWNER,
    KEY_SECRET: "a test secret that is long enough",
    CF_API_TOKEN: "cf-token",
  };
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(bytes as ArrayBuffer).toString("base64url");
}

export async function testKeys() {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
  const fetcher: KeyFetcher = async () => [jwk];
  const sign = async (claims: Record<string, unknown>, kid = "k1") => {
    const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid })));
    const body = b64url(new TextEncoder().encode(JSON.stringify(claims)));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
  };
  return { fetcher, sign };
}

export function claims(extra: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  return { aud: ["aud-1"], iss: "https://team.cloudflareaccess.com", exp: now + 600, iat: now, ...extra };
}

/** A fake Cloudflare API: Access groups, apps and policies in memory. */
export function fakeCloudflare() {
  const state = {
    groups: [] as { id: string; name: string; include: unknown[] }[],
    apps: [] as { id: string; name: string; type: string; domain?: string; self_hosted_domains?: string[] }[],
    policies: new Map<string, { id: string; name: string; decision: string; include: unknown[] }[]>(),
    calls: [] as string[],
  };
  let n = 0;
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push(`${method} ${path}`);
    const ok = (result: unknown) => Response.json({ success: true, result });
    if (path === "/access/groups" && method === "GET") return ok(state.groups);
    if (path === "/access/groups" && method === "POST") {
      const g = { id: `g${++n}`, ...body };
      state.groups.push(g);
      return ok(g);
    }
    const g = /^\/access\/groups\/(.+)$/.exec(path);
    if (g && method === "PUT") {
      const found = state.groups.find((x) => x.id === g[1]);
      Object.assign(found!, body);
      return ok(found);
    }
    if (path === "/access/apps" && method === "GET") return ok(state.apps);
    if (path === "/access/apps" && method === "POST") {
      const a = { id: `a${++n}`, ...body };
      state.apps.push(a);
      return ok(a);
    }
    const p = /^\/access\/apps\/([^/]+)\/policies(?:\/(.+))?$/.exec(path);
    if (p) {
      const list = state.policies.get(p[1]!) ?? [];
      state.policies.set(p[1]!, list);
      if (method === "GET") return ok(list);
      if (method === "POST") {
        const pol = { id: `p${++n}`, ...body };
        list.push(pol);
        return ok(pol);
      }
      if (method === "PUT") {
        Object.assign(list.find((x) => x.id === p[2])!, body);
        return ok({});
      }
    }
    if (path === "/access/service_tokens" && method === "POST") {
      return ok({ id: `t${++n}`, client_id: "cid.access", client_secret: "csecret" });
    }
    return Response.json({ success: false, errors: [{ message: `no fake for ${method} ${path}` }] }, { status: 404 });
  }) as typeof fetch;
  return { state, http };
}

export const ctx = { waitUntil: (p: Promise<unknown>) => void p, passThroughOnException: () => {} } as unknown as ExecutionContext;
