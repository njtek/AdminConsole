export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  ACCOUNT_ID: string;
  ADMIN_EMAIL: string;
  KEY_SECRET: string;
  CF_API_TOKEN: string;
  /** Optional: the console's own Telegram bot, for attack alerts. */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

/** The owner's email in lower case, or "" when the secret is missing (then nobody gets in). */
export function ownerEmail(env: Env): string {
  return (env.ADMIN_EMAIL ?? "").trim().toLowerCase();
}
