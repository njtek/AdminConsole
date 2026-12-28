/**
 * The 15-minute timer: copy refused sign-ins, then send a Telegram message when attacks or refused sign-ins jump.
 * Telegram is optional: with no TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID the console only keeps the counts.
 */

import { CONSOLE_HOST } from "./apps";
import { getSetting, pruneRefused, refusedSince, setSetting } from "./db";
import type { Env } from "./env";
import { SecurityApi } from "./security";

/** An hour counts as a spike when it has at least this many stopped requests ... */
export const SPIKE_MIN = 30;
/** ... and this many times the usual hour. */
export const SPIKE_TIMES = 4;
/** Refused sign-ins in one hour that send a message. */
export const SIGNIN_MIN = 5;
/** At most one message of each kind in this many hours. */
export const QUIET_HOURS = 3;

export function isSpike(count: number, usualPerHour: number): boolean {
  return count >= SPIKE_MIN && count >= SPIKE_TIMES * usualPerHour;
}

export function telegramReady(env: Env): boolean {
  return !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

export async function sendTelegram(env: Env, text: string, http: typeof fetch = fetch): Promise<void> {
  if (!telegramReady(env)) throw new Error("Telegram is not set up");
  const res = await http(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15_000),
  });
  // Never show the address: it holds the bot token.
  if (!res.ok) throw new Error(`Telegram refused the message (HTTP ${res.status})`);
}

/** Send `text` unless a message of this kind went out in the last QUIET_HOURS. Returns whether it was sent. */
async function alertOnce(env: Env, kind: string, text: string, now: Date, http: typeof fetch): Promise<boolean> {
  const last = await getSetting(env.DB, `alert:${kind}`);
  if (last && now.getTime() - Date.parse(last) < QUIET_HOURS * 3600_000) return false;
  await sendTelegram(env, text, http);
  await setSetting(env.DB, `alert:${kind}`, now.toISOString());
  return true;
}

export interface CheckResult {
  saved: number;
  attacks: number;
  refused: number;
  sent: string[];
  errors: string[];
}

export async function runChecks(env: Env, now: Date = new Date(), http: typeof fetch = fetch): Promise<CheckResult> {
  const api = new SecurityApi(env.CF_API_TOKEN, env.ACCOUNT_ID, env.DB, http);
  const out: CheckResult = { saved: 0, attacks: 0, refused: 0, sent: [], errors: [] };
  const page = `https://${CONSOLE_HOST}/security`;

  try {
    out.saved = await api.saveRefusedSignIns(now);
    await pruneRefused(env.DB, now);
  } catch (e) {
    out.errors.push(`sign-in log: ${(e as Error).message}`);
  }

  try {
    const hour = await api.lastHour(now);
    out.attacks = hour.count;
    if (telegramReady(env) && isSpike(hour.count, hour.usualPerHour)) {
      const top = hour.byApp.slice(0, 3).map((a) => `${a.key} ${a.count}`).join(", ");
      const text =
        `Attack spike on your apps: about ${hour.count} requests blocked in the last hour ` +
        `(usual about ${Math.round(hour.usualPerHour)} an hour). Most on: ${top}. Cloudflare blocked them. ${page}`;
      if (await alertOnce(env, "attacks", text, now, http)) out.sent.push("attacks");
    }
  } catch (e) {
    out.errors.push(`attacks: ${(e as Error).message}`);
  }

  try {
    const recent = await refusedSince(env.DB, new Date(now.getTime() - 3600_000));
    out.refused = recent.length;
    if (telegramReady(env) && recent.length >= SIGNIN_MIN) {
      const apps = [...new Set(recent.map((r) => r.app || r.host))].slice(0, 3).join(", ");
      const text = `${recent.length} refused sign-ins in the last hour, on: ${apps}. Cloudflare kept them out. ${page}`;
      if (await alertOnce(env, "signins", text, now, http)) out.sent.push("signins");
    }
  } catch (e) {
    out.errors.push(`sign-in alert: ${(e as Error).message}`);
  }

  await setSetting(env.DB, "security:last_check", JSON.stringify({ at: now.toISOString(), errors: out.errors }));
  return out;
}
