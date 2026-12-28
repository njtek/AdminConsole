# Code quality guide

Same rules as the other njtek apps, adapted for a Cloudflare Worker in TypeScript.

## Language and tools

- TypeScript, strict. One Worker (`src/index.ts`), D1 for storage, Cloudflare Access for sign-in.
- No runtime packages. Dev tools only: wrangler, typescript, vitest, workers-types.
- `npx tsc --noEmit` and `npx vitest run` must pass. One `tests/<module>.test.ts` per module.

## Branches and pull requests

- Never commit to `main`. Branch from the latest `main`, named by what it does (`feat/people-page`). Never use
  `claude` or `codex` in a name.
- One PR per area, opened as a draft. Nothing merges without the owner's go-ahead.
- PR text: summary, rationale, security notes, test results, rollback notes.
- Update docs in the same PR as the change.

## CI

- Fix real failures. Do not re-run a failed job without a cause.
- Checks run only on ready PRs and only when code changes. Jobs run on GitHub's runners, never a home runner.

## Security

- Every request is checked against Cloudflare Access's signed token (team, audience, expiry). With no audience
  or owner set, the console serves nothing.
- Only ADMIN_EMAIL sees pages. App servers reach only `/ai/*`, with a service token the owner made.
- AI keys are AES-GCM encrypted in D1 and never sent to a browser or an app. Never log keys or tokens.
- Changes to Cloudflare Access only add: the console adds its own policy and edits its own `app-*` groups, and
  never removes a rule it did not make.
- Auto-ban edits only the console's own IP list (`console_banned`) and adds one block rule ("Admin console auto-ban")
  to njtek.uk's custom rules; other rules are never changed or removed. Addresses that signed in are never banned.
- Forms are checked to come from the console's own pages (Origin header).

## UI

- Pages use only the components in `src/ui/components.ts`; colours live only in the token block of
  `public/static/app.css`, light and dark. Plain words; one primary button per card; removing asks first.

## Style

- Plain, short sentences in docs. No history in docs: write what is true now.
