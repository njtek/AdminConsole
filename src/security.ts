/**
 * Attack attempts on njtek.uk, read from Cloudflare (needs CF_API_TOKEN with "Zone > Analytics > Read" on njtek.uk
 * and "Account > Access: Audit Logs > Read"). Read only: nothing here changes Cloudflare.
 *
 * Blocked and challenged requests come from the GraphQL analytics API (sampled, kept 31 days on the free plan).
 * Refused sign-ins come from the Access log, which the free plan keeps for 24 hours; the timer copies them to D1.
 */

import { APPS, CONSOLE_HOST, ZONE } from "./apps";
import { getSetting, setSetting } from "./db";

/** What Cloudflare did to a request that we count as an attack attempt. */
export const STOPPED = ["block", "managed_challenge", "challenge", "jschallenge", "connection_close", "force_connection_close"];

const OTHER_HOSTS: Record<string, string> = {
  "shubhvela.njtek.uk": "Shubhvela",
  "tutor.njtek.uk": "TutorHelper",
  [CONSOLE_HOST]: "Admin console",
};

/** The app name for a host as Cloudflare reports it ("tutor.njtek.uk:443" counts as tutor.njtek.uk). */
export function appName(rawHost: string): string {
  const host = rawHost.toLowerCase().replace(/:\d+$/, "");
  return APPS.find((a) => a.host === host)?.name ?? OTHER_HOSTS[host] ?? (host || "Unknown");
}

export type Range = "24h" | "7d" | "30d";
export const RANGES: { id: Range; label: string; hours: number }[] = [
  { id: "24h", label: "24 hours", hours: 24 },
  { id: "7d", label: "7 days", hours: 24 * 7 },
  { id: "30d", label: "30 days", hours: 24 * 30 - 1 }, // Cloudflare allows at most 30 days per query
];

export function rangeOf(text: string | null): Range {
  return RANGES.some((r) => r.id === text) ? (text as Range) : "7d";
}

export interface Count {
  key: string;
  count: number;
}

export interface Event {
  at: string;
  action: string;
  host: string;
  path: string;
  country: string;
  network: string;
  ip: string;
  rule: string;
}

export interface Summary {
  total: number;
  byApp: Count[];
  countries: Count[];
  paths: Count[];
  events: Event[]; // newest first, at most 500
}

/** Add up the same key (for example hosts with and without a port). */
export function tally(rows: Count[], limit = 10): Count[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.key, (m.get(r.key) ?? 0) + r.count);
  return [...m].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}

export class PermissionError extends Error {}

export class SecurityApi {
  constructor(
    private token: string,
    protected account: string,
    protected db: D1Database,
    private http: typeof fetch = fetch,
  ) {}

  protected async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.token) throw new Error("CF_API_TOKEN is not set");
    const http = this.http;
    const res = await http(`https://api.cloudflare.com/client/v4${path}`, {
      ...init,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json()) as { success?: boolean; result?: T; data?: T; errors?: { message: string }[] | null };
    const why = data.errors?.map((e) => e.message).join("; ");
    if (res.status === 401 || res.status === 403 || /not authorized|does not have access|permission/i.test(why ?? "")) {
      throw new PermissionError(why || `HTTP ${res.status}`);
    }
    if (!res.ok || why || data.success === false) throw new Error(`Cloudflare ${path.split("?")[0]}: ${why || `HTTP ${res.status}`}`);
    return (data.result ?? data.data) as T;
  }

  async zoneId(): Promise<string> {
    const saved = await getSetting(this.db, "zone_id");
    if (saved) return saved;
    const zones = await this.request<{ id: string }[]>(`/zones?name=${ZONE}`);
    const id = zones[0]?.id;
    if (!id) throw new PermissionError(`the token can't see the ${ZONE} zone`);
    await setSetting(this.db, "zone_id", id);
    return id;
  }

  protected async graph<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const zone = await this.zoneId();
    const data = await this.request<{ viewer: { zones: T[] } }>("/graphql", {
      method: "POST",
      body: JSON.stringify({ query, variables: { zone, actions: STOPPED, ...variables } }),
    });
    const z = data?.viewer?.zones?.[0];
    if (!z) throw new Error("Cloudflare sent no data for the zone");
    return z;
  }

  /** Counts and the latest events since `since`. */
  async summary(since: Date): Promise<Summary> {
    type G = { count: number; dimensions: Record<string, string> };
    const f = `filter:{datetime_geq:$since,securityAction_in:$actions}`;
    const q = `query($zone:String!,$since:Time!,$actions:[String!]){viewer{zones(filter:{zoneTag:$zone}){
      total:httpRequestsAdaptiveGroups(limit:1,${f}){count}
      hosts:httpRequestsAdaptiveGroups(limit:50,${f},orderBy:[count_DESC]){count dimensions{key:clientRequestHTTPHost}}
      countries:httpRequestsAdaptiveGroups(limit:10,${f},orderBy:[count_DESC]){count dimensions{key:clientCountryName}}
      paths:httpRequestsAdaptiveGroups(limit:10,${f},orderBy:[count_DESC]){count dimensions{key:clientRequestPath}}
      events:firewallEventsAdaptive(limit:500,filter:{datetime_geq:$since,action_in:$actions},orderBy:[datetime_DESC]){
        datetime action clientRequestHTTPHost clientRequestPath clientCountryName clientAsnDescription clientIP description}
    }}}`;
    const z = await this.graph<Record<string, G[] & Record<string, string>[]>>(q, { since: since.toISOString() });
    const counts = (rows: G[] | undefined, key: (k: string) => string = (k) => k) =>
      (rows ?? []).map((r) => ({ key: key(r.dimensions.key ?? ""), count: r.count }));
    const events = ((z.events ?? []) as unknown as Record<string, string>[]).map((e) => ({
      at: e.datetime ?? "",
      action: e.action ?? "",
      host: e.clientRequestHTTPHost ?? "",
      path: e.clientRequestPath ?? "",
      country: e.clientCountryName ?? "",
      network: e.clientAsnDescription ?? "",
      ip: e.clientIP ?? "",
      rule: e.description ?? "",
    }));
    return {
      total: (z.total as G[] | undefined)?.[0]?.count ?? 0,
      byApp: tally(counts(z.hosts as G[], appName), 50),
      countries: tally(counts(z.countries as G[])),
      paths: tally(counts(z.paths as G[])),
      events,
    };
  }

  /** Stopped requests in the last hour, per app, and the hourly average over the 7 days before. */
  async lastHour(now: Date): Promise<{ count: number; byApp: Count[]; usualPerHour: number }> {
    type G = { count: number; dimensions?: { key: string } };
    const hour = new Date(now.getTime() - 3600_000);
    const week = new Date(hour.getTime() - 7 * 24 * 3600_000);
    const q = `query($zone:String!,$hour:Time!,$week:Time!,$actions:[String!]){viewer{zones(filter:{zoneTag:$zone}){
      now:httpRequestsAdaptiveGroups(limit:50,filter:{datetime_geq:$hour,securityAction_in:$actions},orderBy:[count_DESC]){count dimensions{key:clientRequestHTTPHost}}
      week:httpRequestsAdaptiveGroups(limit:1,filter:{datetime_geq:$week,datetime_lt:$hour,securityAction_in:$actions}){count}
    }}}`;
    const z = await this.graph<{ now?: G[]; week?: G[] }>(q, { hour: hour.toISOString(), week: week.toISOString() });
    const byApp = tally((z.now ?? []).map((r) => ({ key: appName(r.dimensions?.key ?? ""), count: r.count })), 50);
    return { count: byApp.reduce((s, r) => s + r.count, 0), byApp, usualPerHour: (z.week?.[0]?.count ?? 0) / (7 * 24) };
  }

  /** Addresses that signed in to an app in the last 24 hours, filled by saveRefusedSignIns. Never auto-banned. */
  signedIn = new Set<string>();

  /** Addresses with the most stopped requests in the last hour. */
  async topAddresses(now: Date): Promise<Count[]> {
    type G = { count: number; dimensions?: { key: string } };
    const q = `query($zone:String!,$hour:Time!,$actions:[String!]){viewer{zones(filter:{zoneTag:$zone}){
      ips:httpRequestsAdaptiveGroups(limit:100,filter:{datetime_geq:$hour,securityAction_in:$actions},orderBy:[count_DESC]){count dimensions{key:clientIP}}
    }}}`;
    const z = await this.graph<{ ips?: G[] }>(q, { hour: new Date(now.getTime() - 3600_000).toISOString() });
    return (z.ips ?? []).map((r) => ({ key: r.dimensions?.key ?? "", count: r.count })).filter((r) => r.key);
  }

  /** Copy refused sign-ins from the Access log (last 24 hours) into D1. Returns how many were new. */
  async saveRefusedSignIns(now: Date): Promise<number> {
    type Row = { ray_id?: string; created_at?: string; app_name?: string; app_domain?: string; user_email?: string; country?: string; ip_address?: string; allowed?: boolean };
    const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
    const rows = await this.request<Row[]>(
      `/accounts/${this.account}/access/logs/access_requests?limit=1000&direction=desc&since=${encodeURIComponent(since)}`,
    );
    let added = 0;
    for (const r of rows ?? []) {
      if (r.allowed === true && r.ip_address) this.signedIn.add(r.ip_address);
      if (r.allowed !== false || !r.ray_id || !r.created_at) continue;
      const at = r.created_at.replace("T", " ").slice(0, 19);
      const res = await this.db
        .prepare("INSERT OR IGNORE INTO signin_refused (ray_id, at, app, host, email, country, ip) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(r.ray_id, at, r.app_name ?? "", r.app_domain ?? "", (r.user_email ?? "").toLowerCase(), (r.country ?? "").toUpperCase(), r.ip_address ?? "")
        .run();
      if ((res as { meta?: { changes?: number } }).meta?.changes !== 0) added++;
    }
    return added;
  }
}
