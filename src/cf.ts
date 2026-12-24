/**
 * Cloudflare Access, through its API (needs CF_API_TOKEN with "Access: Apps and Policies Edit" and
 * "Access: Organizations, Identity Providers, and Groups Edit" and "Access: Service Tokens Edit").
 *
 * Each app has one Access group, app-<id>, listing the emails that may open it; the owner is always in it.
 * Putting an app "on the console list" adds one allow policy, "Admin console list", that includes that group.
 * Nothing else on the app's Access setup is changed or removed, so nobody who could get in before is locked out
 * by that step.
 */

import type { App } from "./apps";

export const POLICY_NAME = "Admin console list";
export const SERVICE_POLICY = "App servers";

type Rule = { email?: { email: string }; group?: { id: string }; service_token?: { token_id: string } };

interface Group {
  id: string;
  name: string;
  include: Rule[];
}
interface AccessApp {
  id: string;
  name: string;
  type: string;
  domain?: string;
  self_hosted_domains?: string[];
  aud?: string;
}
interface Policy {
  id: string;
  name: string;
  decision: string;
  include: Rule[];
  precedence?: number;
}

export class AccessApi {
  constructor(
    private token: string,
    private account: string,
    private http: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.token) throw new Error("CF_API_TOKEN is not set");
    const http = this.http; // called unbound: Workers refuse fetch with another object as `this`
    const res = await http(`https://api.cloudflare.com/client/v4/accounts/${this.account}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as { success: boolean; result: T; errors?: { message: string }[] };
    if (!res.ok || !data.success) {
      const why = data.errors?.map((e) => e.message).join("; ") || `HTTP ${res.status}`;
      throw new Error(`Cloudflare ${method} ${path.split("?")[0]}: ${why}`);
    }
    return data.result;
  }

  /** app id -> emails, for every app-<id> group. */
  async groupEmails(): Promise<Map<string, { id: string; emails: string[] }>> {
    const groups = await this.call<Group[]>("GET", "/access/groups?per_page=100");
    const out = new Map<string, { id: string; emails: string[] }>();
    for (const g of groups) {
      if (!g.name.startsWith("app-")) continue;
      const emails = g.include.flatMap((r) => (r.email ? [r.email.email.toLowerCase()] : []));
      out.set(g.name.slice(4), { id: g.id, emails: [...new Set(emails)].sort() });
    }
    return out;
  }

  /** Replace who is in an app's group. The owner is always kept in, so the group is never empty. */
  async setEmails(appId: string, emails: string[], owner: string, known?: { id: string }): Promise<string> {
    const list = [...new Set([owner, ...emails].map((e) => e.toLowerCase()))].sort();
    const body = { name: `app-${appId}`, include: list.map((email) => ({ email: { email } })), exclude: [], require: [] };
    if (known) {
      await this.call("PUT", `/access/groups/${known.id}`, body);
      return known.id;
    }
    const made = await this.call<Group>("POST", "/access/groups", body);
    return made.id;
  }

  async apps(): Promise<AccessApp[]> {
    return this.call<AccessApp[]>("GET", "/access/apps?per_page=100");
  }

  static forHost(apps: AccessApp[], host: string): AccessApp | undefined {
    return apps.find(
      (a) => a.type === "self_hosted" && (a.domain === host || (a.self_hosted_domains ?? []).includes(host)),
    );
  }

  async policies(appId: string): Promise<Policy[]> {
    return this.call<Policy[]>("GET", `/access/apps/${appId}/policies`);
  }

  /** Whether each host has the console's policy on it. */
  async managedHosts(hosts: string[]): Promise<Map<string, boolean>> {
    const apps = await this.apps();
    const out = new Map<string, boolean>();
    for (const host of hosts) {
      const app = AccessApi.forHost(apps, host);
      out.set(host, app ? (await this.policies(app.id)).some((p) => p.name === POLICY_NAME) : false);
    }
    return out;
  }

  /**
   * Put an app on the console list: make its Access app if there is none for its host, then add the
   * "Admin console list" policy. Existing policies are left as they are.
   */
  async connect(app: App, groupId: string): Promise<void> {
    let access = AccessApi.forHost(await this.apps(), app.host);
    if (!access) {
      access = await this.call<AccessApp>("POST", "/access/apps", {
        type: "self_hosted",
        name: app.name,
        domain: app.host,
        session_duration: "24h",
        app_launcher_visible: true,
      });
    }
    const existing = await this.policies(access.id);
    if (existing.some((p) => p.name === POLICY_NAME)) return;
    await this.call("POST", `/access/apps/${access.id}/policies`, {
      name: POLICY_NAME,
      decision: "allow",
      include: [{ group: { id: groupId } }],
      precedence: existing.length + 1,
    });
  }

  /** A new service token for an app server, allowed into the console's /ai path. Its secret is shown once. */
  async makeServiceToken(appId: string, consoleHost: string): Promise<{ client_id: string; client_secret: string }> {
    const token = await this.call<{ id: string; client_id: string; client_secret: string }>(
      "POST",
      "/access/service_tokens",
      { name: `admin-console-${appId}`, duration: "8760h" },
    );
    const console = AccessApi.forHost(await this.apps(), consoleHost);
    if (!console) throw new Error(`No Access app for ${consoleHost}`);
    const policies = await this.policies(console.id);
    const current = policies.find((p) => p.name === SERVICE_POLICY);
    const include = [...(current?.include ?? []), { service_token: { token_id: token.id } }];
    const body = { name: SERVICE_POLICY, decision: "non_identity", include };
    if (current) await this.call("PUT", `/access/apps/${console.id}/policies/${current.id}`, body);
    else await this.call("POST", `/access/apps/${console.id}/policies`, { ...body, precedence: policies.length + 1 });
    return { client_id: token.client_id, client_secret: token.client_secret };
  }
}
