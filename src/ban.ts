/**
 * Auto-ban: addresses with many blocked requests in an hour go on a Cloudflare IP list for BAN_DAYS, and one block
 * rule on njtek.uk refuses everything from that list. Needs CF_API_TOKEN with "Account > Account Filter Lists > Edit"
 * and "Zone > Zone WAF > Edit". The console makes and edits only its own list and its own rule, and never removes a
 * rule it did not make.
 */

import { appName, SecurityApi } from "./security";

export const LIST_NAME = "console_banned";
export const RULE_NAME = "Admin console auto-ban";
/** Blocked requests from one address in one hour (Cloudflare's sampled count) that get it banned. */
export const BAN_MIN = 20;
export const BAN_DAYS = 7;
/** At most this many new bans per run, so a mistake stays small. */
export const MAX_NEW = 50;

export interface Ban {
  id: string;
  ip: string;
  until: string; // ISO time, "" when the comment has none
  why: string;
}

/** Comments look like "until 2027-01-04T08:00:00.000Z · 40 blocked on Shubhvela". */
export function banComment(until: Date, why: string): string {
  return `until ${until.toISOString()} · ${why}`.slice(0, 500);
}

export function parseBan(item: { id: string; ip?: string; comment?: string }): Ban {
  const m = /^until (\S+)(?: · (.*))?$/.exec(item.comment ?? "");
  return { id: item.id, ip: item.ip ?? "", until: m?.[1] ?? "", why: m?.[2] ?? item.comment ?? "" };
}

export function expired(b: Ban, now: Date): boolean {
  const t = Date.parse(b.until);
  return Number.isFinite(t) && t <= now.getTime();
}

export class BanApi extends SecurityApi {
  private listId = "";

  /** The console's IP list, made if missing. */
  async list(make = true): Promise<string> {
    if (this.listId) return this.listId;
    const lists = await this.request<{ id: string; name: string }[]>(`/accounts/${this.account}/rules/lists`);
    const found = lists.find((l) => l.name === LIST_NAME);
    if (found) return (this.listId = found.id);
    if (!make) return "";
    const made = await this.request<{ id: string }>(`/accounts/${this.account}/rules/lists`, {
      method: "POST",
      body: JSON.stringify({ name: LIST_NAME, kind: "ip", description: "Addresses the admin console banned. Edited by the console." }),
    });
    return (this.listId = made.id);
  }

  /** The block rule on njtek.uk that uses the list, added if missing. Other rules are left as they are. */
  async ensureRule(): Promise<void> {
    const zone = await this.zoneId();
    const phase = `/zones/${zone}/rulesets/phases/http_request_firewall_custom/entrypoint`;
    const rule = { action: "block", expression: `ip.src in $${LIST_NAME}`, description: RULE_NAME, enabled: true };
    let ruleset: { id: string; rules?: { description?: string }[] } | null = null;
    try {
      ruleset = await this.request(phase);
    } catch (e) {
      if (!/404|not found|could not find/i.test((e as Error).message)) throw e;
    }
    if (!ruleset) {
      await this.request(phase, { method: "PUT", body: JSON.stringify({ rules: [rule] }) });
      return;
    }
    if ((ruleset.rules ?? []).some((r) => r.description === RULE_NAME)) return;
    await this.request(`/zones/${zone}/rulesets/${ruleset.id}/rules`, { method: "POST", body: JSON.stringify(rule) });
  }

  async bans(): Promise<Ban[]> {
    const id = await this.list(false);
    if (!id) return [];
    const items = await this.request<{ id: string; ip?: string; comment?: string }[]>(
      `/accounts/${this.account}/rules/lists/${id}/items?per_page=500`,
    );
    return (items ?? []).map(parseBan).sort((a, b) => b.until.localeCompare(a.until));
  }

  async unban(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const id = await this.list(false);
    if (!id) return;
    await this.request(`/accounts/${this.account}/rules/lists/${id}/items`, {
      method: "DELETE",
      body: JSON.stringify({ items: ids.map((x) => ({ id: x })) }),
    });
  }

  /** One timer run: free expired bans, then ban busy attackers. Returns the addresses banned. */
  async run(now: Date): Promise<string[]> {
    // Never ban without knowing who signed in: if the Access log can't be read, this throws and nobody is banned.
    if (!this.signedIn.size) await this.saveRefusedSignIns(now);
    const listId = await this.list();
    await this.ensureRule();
    const current = await this.bans();
    await this.unban(current.filter((b) => expired(b, now)).map((b) => b.id));
    const listed = new Set(current.filter((b) => !expired(b, now)).map((b) => b.ip));

    const [top, events] = await Promise.all([this.topAddresses(now), this.summary(new Date(now.getTime() - 3600_000))]);
    const where = new Map<string, string>();
    for (const e of events.events) if (e.ip && !where.has(e.ip)) where.set(e.ip, appName(e.host));
    const until = new Date(now.getTime() + BAN_DAYS * 86_400_000);
    const fresh = top
      .filter((t) => t.count >= BAN_MIN && !listed.has(t.key) && !this.signedIn.has(t.key))
      .slice(0, MAX_NEW)
      .map((t) => ({ ip: t.key, comment: banComment(until, `${t.count} blocked in an hour${where.has(t.key) ? ` on ${where.get(t.key)}` : ""}`) }));
    if (fresh.length) {
      await this.request(`/accounts/${this.account}/rules/lists/${listId}/items`, { method: "POST", body: JSON.stringify(fresh) });
    }
    return fresh.map((f) => f.ip);
  }
}
