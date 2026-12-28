/** D1 reads and writes. Emails are always stored in lower case. */

export interface Person {
  email: string;
  name: string;
  note: string;
  ai_allowed: number;
  ai_cap_usd: number | null;
  added_at: string;
}

export function cleanEmail(text: string): string {
  return text.trim().toLowerCase();
}

export function validEmail(text: string): boolean {
  return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(text) && text.length <= 200;
}

export async function people(db: D1Database): Promise<Person[]> {
  const r = await db.prepare("SELECT * FROM person ORDER BY email").all<Person>();
  return r.results;
}

export async function person(db: D1Database, email: string): Promise<Person | null> {
  return db.prepare("SELECT * FROM person WHERE email = ?").bind(cleanEmail(email)).first<Person>();
}

export async function savePerson(db: D1Database, p: Omit<Person, "added_at">): Promise<void> {
  await db
    .prepare(
      `INSERT INTO person (email, name, note, ai_allowed, ai_cap_usd) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (email) DO UPDATE SET name = excluded.name, note = excluded.note,
         ai_allowed = excluded.ai_allowed, ai_cap_usd = excluded.ai_cap_usd`,
    )
    .bind(cleanEmail(p.email), p.name, p.note, p.ai_allowed ? 1 : 0, p.ai_cap_usd)
    .run();
}

export async function dropPerson(db: D1Database, email: string): Promise<void> {
  await db.prepare("DELETE FROM person WHERE email = ?").bind(cleanEmail(email)).run();
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM setting WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string | null): Promise<void> {
  if (value === null) await db.prepare("DELETE FROM setting WHERE key = ?").bind(key).run();
  else
    await db
      .prepare("INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
      .bind(key, value)
      .run();
}

export async function settingsWithPrefix(db: D1Database, prefix: string): Promise<{ key: string; value: string }[]> {
  const r = await db
    .prepare("SELECT key, value FROM setting WHERE key >= ? AND key < ? ORDER BY key")
    .bind(prefix, `${prefix}\uffff`)
    .all<{ key: string; value: string }>();
  return r.results;
}

export async function log(db: D1Database, what: string): Promise<void> {
  await db.prepare("INSERT INTO change_log (what) VALUES (?)").bind(what.slice(0, 500)).run();
}

export async function recentLog(db: D1Database): Promise<{ at: string; what: string }[]> {
  const r = await db.prepare("SELECT at, what FROM change_log ORDER BY id DESC LIMIT 100").all<{ at: string; what: string }>();
  return r.results;
}

/** The first day of this month in India time, as D1's UTC datetime text. */
export function monthStartUtc(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const startIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000;
  return new Date(startIst).toISOString().replace("T", " ").slice(0, 19);
}

export interface Spend {
  email: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export async function monthSpend(db: D1Database, now: Date = new Date()): Promise<Spend[]> {
  const r = await db
    .prepare(
      `SELECT email, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
              SUM(cost_usd) AS cost_usd
       FROM ai_call WHERE at >= ? GROUP BY email ORDER BY cost_usd DESC`,
    )
    .bind(monthStartUtc(now))
    .all<Spend>();
  return r.results;
}

export async function spendOf(db: D1Database, email: string, now: Date = new Date()): Promise<number> {
  const row = await db
    .prepare("SELECT COALESCE(SUM(cost_usd), 0) AS c FROM ai_call WHERE email = ? AND at >= ?")
    .bind(cleanEmail(email), monthStartUtc(now))
    .first<{ c: number }>();
  return row?.c ?? 0;
}

export async function recordCall(
  db: D1Database,
  c: { email: string; app: string; model: string; input_tokens: number; output_tokens: number; cost_usd: number },
): Promise<void> {
  await db
    .prepare("INSERT INTO ai_call (email, app, model, input_tokens, output_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(cleanEmail(c.email), c.app, c.model, c.input_tokens, c.output_tokens, c.cost_usd)
    .run();
}

/** Refused sign-ins copied from the Access log (src/security.ts). */
export interface Refused {
  at: string;
  app: string;
  host: string;
  email: string;
  country: string;
  ip: string;
}

function utc(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export async function refusedSince(db: D1Database, since: Date): Promise<Refused[]> {
  const r = await db
    .prepare("SELECT at, app, host, email, country, ip FROM signin_refused WHERE at >= ? ORDER BY at DESC LIMIT 200")
    .bind(utc(since))
    .all<Refused>();
  return r.results;
}

export async function pruneRefused(db: D1Database, now: Date): Promise<void> {
  await db.prepare("DELETE FROM signin_refused WHERE at < ?").bind(utc(new Date(now.getTime() - 90 * 24 * 3600_000))).run();
}
