# Setup

## How it works

- Cloudflare Access signs everyone in (email code, or Google if added as a login method). One sign-in covers every
  app on njtek.uk for 24 hours. Free for up to 50 people.
- Each app has an Access group `app-<id>` listing who may open it. You are always in every group.
- The console edits those groups. Cloudflare does the checking, so the apps need no code for it.
- The AI key is kept encrypted in the console. Apps send AI calls through `https://admin.njtek.uk/ai/...` with an app
  token and the person's email; the console checks the person may use it, adds the key and counts the cost.

## One-time steps (owner)

1. Cloudflare token: add these permissions to the org's `CLOUDFLARE_API_TOKEN` (Account: Access: Apps and Policies
   Edit; Access: Organizations, Identity Providers, and Groups Edit; Access: Service Tokens Edit; D1 Edit;
   Workers Scripts Edit; Access: Audit Logs Read; Account Filter Lists Edit. Zone njtek.uk: Workers Routes Edit,
   DNS Edit, Analytics Read, Zone WAF Edit). Audit Logs and Analytics feed the Security tab; Filter Lists and
   Zone WAF are for auto-ban.
2. GitHub: make sure the org secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are available to
   AdminConsole, and add an Actions variable `ADMIN_EMAIL` with your sign-in email.
3. Merge the console PR. The deploy workflow makes the D1 database and the console's own Access app (only you),
   then deploys to admin.njtek.uk.
4. Open https://admin.njtek.uk, add people on People, and on Apps press "Put on console list" for one app at a
   time. That adds a policy; rules already on the app stay, so nobody who could get in loses access by that step.
5. AI key: save it on the AI key page, then "Make app token" for RBIRegHelper and put the shown values in its
   server settings (`CONSOLE_URL`, `CONSOLE_CLIENT_ID`, `CONSOLE_CLIENT_SECRET`).

## Security tab

- Shows what Cloudflare blocked or challenged on every njtek.uk app (last 24 hours, 7 days or 30 days), where it
  came from, what it tried, and sign-ins Cloudflare Access refused. Read-only; it changes nothing in Cloudflare.
- Free plan limits: attack counts are Cloudflare's sampled estimates, kept 31 days. The Access sign-in log is kept
  only 24 hours, so a 15-minute timer copies refused sign-ins into D1 and keeps them 90 days.
- Visits to workers.dev or onrender.com addresses skip njtek.uk and are not counted.
- Telegram alerts (optional): make a bot for the console with @BotFather, send it any message, and find your chat
  id (for example with @userinfobot). Add the repo secrets `ADMIN_TELEGRAM_BOT_TOKEN` and `ADMIN_TELEGRAM_CHAT_ID`
  in AdminConsole, then run the deploy workflow. "Send test message" on the Security tab checks it.
- An alert goes out when one hour has at least 30 blocked requests and 4 times the usual hour, or 5 refused
  sign-ins; at most one of each every 3 hours. The numbers live in `src/alerts.ts`.

## Auto-ban

- Every 15 minutes the console bans any address with 20 or more blocked requests in the last hour (Cloudflare's
  sampled count) for 7 days, at most 50 new addresses a run. Addresses that signed in to an app in the last 24 hours
  are never banned; if the sign-in log can't be read, nobody is banned.
- Bans live in the Cloudflare IP list `console_banned` (the free plan allows one list, 10,000 addresses). One custom
  rule on njtek.uk, "Admin console auto-ban", blocks the list. The console adds that rule once and changes no other.
- The Security tab lists bans with an Unban button, and has an on/off switch. Turning it off stops new bans; existing
  ones end on their date or when you unban them.
- To remove it fully: turn it off, then delete the rule in Security > WAF > Custom rules and the list in Manage
  account > Configurations > Lists.

## Undo

- Remove a person: People, Remove. Take an app off the console: delete its "Admin console list" policy in
  Cloudflare Zero Trust > Access > Applications.
