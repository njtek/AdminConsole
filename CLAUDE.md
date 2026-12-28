# Admin console

Read [CODEQUALITY.md](CODEQUALITY.md) before you plan work. Setup steps for the owner: [docs/SETUP.md](docs/SETUP.md).

## Map

- `src/index.ts`: routes. `identify` reads the Access token: the owner (ADMIN_EMAIL) gets pages, an app server with
  a known service token gets `/ai/*`, anyone else gets 403.
- `src/jwt.ts`: checks Access tokens with the team's public keys.
- `src/cf.ts`: Cloudflare Access API. One group `app-<id>` per app (owner always in it); "Put on console list" adds
  the "Admin console list" policy to the app's Access app (made if missing). App tokens are Access service tokens
  added to the console's "App servers" policy.
- `src/apps.ts`: the apps and their hosts. Add a new app here.
- `src/ai.ts`: the shared-key relay (`/ai/anthropic/*`, `/ai/openai/*`), who may use it, usage and cost.
- `src/security.ts`: read-only Cloudflare analytics (GraphQL) and the Access sign-in log for the Security tab.
- `src/alerts.ts`: the 15-minute timer (`scheduled`): copies refused sign-ins to D1, runs auto-ban, sends Telegram
  spike alerts.
- `src/ban.ts`: auto-ban. Its own Cloudflare IP list `console_banned` plus one block rule on njtek.uk.
- `src/db.ts`, `migrations/`: D1 tables `person`, `setting` (encrypted keys, prices, token-to-app map),
  `ai_call`, `change_log`, `signin_refused`.
- `src/pages/*`, `src/ui/*`: server-made pages; `public/static/` holds the CSS, a small script and the logo.
- `scripts/bootstrap.mjs`: run by the deploy workflow; makes the D1 database and the console's Access app if missing.

## Run and test

```bash
npm ci
npx tsc --noEmit
npx vitest run
```

Tests use a fake D1 (Node's built-in SQLite), test-signed tokens and a fake Cloudflare API; nothing leaves the
machine and nothing is spent.
