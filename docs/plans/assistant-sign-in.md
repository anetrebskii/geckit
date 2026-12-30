# Assistant sign-in: expiry notices and sign-in from the app and channels

- Request: notify about an assistant's sign-in ending, in the app and in Slack, Telegram and Discord, and let people sign in again from the app and from the channels, through new assistant provider methods. Day plan: `my-workspace/tasks/2026-12-30.md`, GeckIt.
- Checkout: `/Users/alex/Projects/mine/geckit`, main; `/Users/alex/Projects/mine/geckit-claude-tmux`, main.
- Started: 2026-12-30

## Acceptance conditions

See [the UX document](../ux/assistant-sign-in.md#acceptance-conditions).

- Assumption: `loginExpiresAt` is when the sign-in itself ends, not the hourly access token (Alex's says 2027-01-08, nine days out; the VM's "reached its time limit" matched it).
- Fact, checked 2026-12-30: `claude auth login` without a terminal prints the link, opens a browser where it can, and reads "Paste code here if prompted >" from stdin; a wrong code prints "Couldn't log in: That code wasn't accepted…" and exits 1.
- Fact: `claude auth status` answers with the network blocked, so reading the expiry on a timer reaches nobody.
- Fact: `codex login --device-auth` exists in codex-cli 0.177.4.
- Unknown: how long `claude auth login` waits for a code before it gives up. GeckIt stops waiting after 15 minutes either way.

## Design

- `ClaudeAccount.expiresAt?: number` and optional `LlmProvider.signIn(): Promise<ProviderSignIn>` (`main/sessions/provider.ts`).
- `core/sign-in.ts`: one sign-in at a time per provider; the app's sheet calls it over RPC; channels get a sealed page link made with a one-time receiver key and the secrets relay (`kind: 'signin'`).
- Expiry: checked when an account is read and every 6 hours; one warning per `expiresAt`.
- Channels: a new `said` event carries GeckIt's own text to a thread.
- After a sign-in: Manager threads that failed are retried.

## Progress

### 1. Prepare the UX document

- [x] Done
- Evidence: `docs/ux/assistant-sign-in.md`

### 2. Prepare the UI and test it

- [x] Done
- Evidence: `client/src/renderer/sign-in-preview.html` (states via `?state=starting|code|device|checking|signed|failed&theme=dark`), shots in `/private/tmp/claude-501/s/817211468004/scratchpad/signin-sheet2/`; the sealed page's shots in `/private/tmp/claude-501/s/817211468004/scratchpad/signin-page/`.

### 3. Write the feature code

- [x] Done
- Evidence: `main/sessions/sign-in.ts`, `provider.ts` (`signIn`, `expiresAt`), `core/sign-in.ts` (`SignIns`, `SignInNotices`), `core/runtime.ts`, `core/application.ts` (`chat:signIn`, `chat:signInCode`, `chat:signInCancel`), the `said` channel event in Slack, Telegram and Discord, `chat/SignInSheet.tsx`, `signal/functions/secrets.js` and `viewer/secret.ts` (`kind: 'signin'`), and the tmux library (`signedOut`, `signIn`, `expiresAt`). `npm run typecheck` and `npm run lint` clean.

### 4. Update the related distributed skills

- [x] Done
- Evidence: `skills/configure-remote-geckit` version 2, `references/deployments.md`; `docs/provider-plugins.md#sign-in`.

### 5. Update the feature list

- [ ] Done
- Evidence: entry proposed to Alex 2026-12-30, waiting for approval.

### 6. Write unit tests

- [x] Done
- Evidence: `client/test/assistant-sign-in.test.ts` (11), `account.test.ts`, `discord.test.ts`; `signal/functions/test/secret-card.test.js`; tmux `test/sign-in.test.mjs` (5) and the signed-out step in `test/tmux.test.mjs`. Full client suite: 2690 passed, 1 failed (`store.test.ts`, passes alone: a timing flake, not this change).

### 7. Test the feature through UI tools

- [x] Done
- Evidence: built desktop, isolated home, data and Claude config (`GECKIT_DESKTOP_INTEGRATION=1 npx vitest run test/desktop-core.test.ts -t "offers sign-in"`): the Assistants chip says Sign in required, its panel's Sign in starts a real `claude auth login`, the sheet shows the link and code field, Cancel stops it and closes the sheet. Channel path on the Firebase emulators (demo project): the sign-in card is accepted, the built page shows the real Claude link, a wrong code typed there reaches `claude auth login` sealed, and Claude's refusal comes back as `failed` with its reason. Real Claude Code 2.1.358 signed out says "Not logged in · Please run /login", read as `signedOut`. Not run: a sign-in completed with a real code, a Slack, Telegram or Discord thread, a Codex device sign-in completed.

### 8. Test the final UI

- [x] Done
- Evidence: light and dark reviewed; step list aligned with the title after review; `performance-review`: no problems, phone needs a rebuild.

## Result

- Delivery: GeckIt commit 9912965f on main, released as v1.474.0 and promoted to Stable on 2026-12-30; relay function `secret` and hosting deployed to `geckit-signal`; geckit-claude-tmux b9df37f on main. TwinsAI bot (twinsaibot-prod) and ENTech bot (entechbot-prod) run v1.474.0, rollback copies `/opt/geckit/service.rollback-before-v1.474.0-*`.
- Remaining blockers: the feature-list entry waits for Alex's approval; EntechBot's `var.versions` still pins v1.461.0; a sign-in completed with a real code is not yet observed.
