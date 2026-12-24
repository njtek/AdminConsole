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
   Workers Scripts Edit. Zone njtek.uk: Workers Routes Edit, DNS Edit).
2. GitHub: make sure the org secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are available to
   AdminConsole, and add an Actions variable `ADMIN_EMAIL` with your sign-in email.
3. Merge the console PR. The deploy workflow makes the D1 database and the console's own Access app (only you),
   then deploys to admin.njtek.uk.
4. Open https://admin.njtek.uk, add people on People, and on Apps press "Put on console list" for one app at a
   time. That adds a policy; rules already on the app stay, so nobody who could get in loses access by that step.
5. AI key: save it on the AI key page, then "Make app token" for RBIRegHelper and put the shown values in its
   server settings (`CONSOLE_URL`, `CONSOLE_CLIENT_ID`, `CONSOLE_CLIENT_SECRET`).

## Undo

- Remove a person: People, Remove. Take an app off the console: delete its "Admin console list" policy in
  Cloudflare Zero Trust > Access > Applications.
