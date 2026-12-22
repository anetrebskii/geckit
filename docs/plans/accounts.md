# Optional accounts

- Request: Firebase accounts with Google sign-in, to map devices to people, stop duplicate pushes and show who uses the app. Alex, 2026-12-22: "It won't be mandatory", "You still can use without sign in".
- Checkout: `main`, no worktree
- Started: 2026-12-22

## Acceptance conditions

- Never signing in -> GeckIt works as released, and nothing asks for an account outside the sidebar's account button.
- "Sign in with Google" -> the browser opens, and after Google accepts, the account card shows the email.
- A phone signed in to the same account as a computer, its person active at any signed-in computer -> no push; idle for a minute or locked -> push.
- Another person's phone on the same computer -> push either way.
- "Delete account" -> the user, their phones and their computers' last use are gone from Firebase.
- Assumption: "show who is using the app" means Alex sees users in the Firebase console.
- The phone app offers the same account: Google, sign out, delete.
- Unknown: Sign in with Apple needs a Services ID in the Apple developer account; who creates it.
- Found 2026-12-22: enabling Google live needs a public support email (HTTP 400 without it). Alex chooses it.

## Found

- `geckit-signal` has no Firebase Authentication yet: `auth:export` answers CONFIGURATION_NOT_FOUND.
- Every phone push goes through the `push` function, and the phone's token names the phone there.
- `client/src/service/remote/access.ts`, `service/index.ts` and `test/remote-access.test.ts` hold an uncommitted change from session codex:01a29da2-d26b-73e3-8b7f-e5ffbbe1fabe that this design replaces.

## Progress

Work through the items in order. Check an item only when it is done, and write its evidence under it: a document path, screenshot path, test name or command with its result. Replace the instructions of a skipped item with `Not applicable: <reason>`. Update this file as each item finishes.

### 1. Prepare the UX document

- [x] Approved by Alex 2026-12-22, updated to what was built
- Skill: `define-ux-behavior`
- Do: write or update the project's UX document in its existing folder, such as `docs/ux/<feature>.md`. Cover entry points, every state (empty, loading, in progress, success, error, disabled), the transitions between them and what triggers each, exact wording of labels, messages and notifications, and the acceptance conditions above.
- Not applicable when: backend-only change with no visible behavior, or a cosmetic edit.
- Evidence: docs/ux/accounts.md

### 2. Prepare the UI and test it

- [x] Approved by Alex 2026-12-22
- Skill: `build-app-ui`
- Do: build the screens from the UX document with the product's own components and tokens, using sample data before connecting real logic. Render each state from item 1 and inspect it in full-screen context in light and dark themes, with keyboard focus, scrolling and the target viewport sizes. Fix visible problems and save the screenshots you reviewed.
- Not applicable when: the change has no visible UI.
- Evidence: docs/design/accounts-phone.html for the phone, on the phone's own markup, at 390 x 844. docs/design/accounts.html, redrawn 2026-12-22 with the account in the sidebar corner on the real Chat window's markup. Reviewed in Chrome with sample data, light and dark, sidebar folded and named, 1000 px wide, the sign-in page at 390: sign in, cancel, choose a phone, delete question, Escape and focus.

### 3. Write the feature code

- [x] Done
- Skill: `write-code`
- Do: connect the UI from item 2 to real behavior with the smallest change that meets every acceptance condition and UX state. Run the repository's typecheck, lint and build.
- Evidence: `client` typecheck and lint pass, `mobile` typecheck shows only the two `react` import errors it had before; iPhone app builds for the simulator; service and phone page build.
### 4. Update the related distributed skills

- [x] Done
- Skill: `define-skill`
- Do: search the skills, prompts and agent guides the product ships for the feature's commands, flags, settings and names. Update the ones that describe the changed behavior, follow the repository's skill format and run its skill checks. Leave unrelated skills unchanged.
- Not applicable when: the product ships no skills, or none describes the feature.
- Evidence: Not applicable: no distributed skill describes signing in, devices or pushes; CLAUDE.md has an Accounts section.
### 5. Update the feature list

- [ ] Waiting for Alex to approve the entry
- Standard: Write and Cut (`shared/standards/text__write_and_cut/STANDARD.md`) for the entry's wording; the repository's instructions for its rules.
- Do: open the repository's feature list, such as `docs/features.md`, and describe the user-visible workflow, not the implementation. Expand an existing entry instead of adding a duplicate. When the instructions require approval, show the exact proposed entry and add it only after approval. Add evidence to the audit file when the repository keeps one.
- Not applicable when: the repository keeps no feature list.
- Evidence: Proposed in the conversation.
### 6. Write unit tests

- [x] Done
- Reference: implement-change verification for the test run; `write-code` strict TypeScript rules for TypeScript tests.
- Do: test observable behavior: inputs and outputs, state transitions, error cases and the reported regression. Use the repository's test framework and recorded fixtures; do not assert private details. Run the affected test files, then the full suite.
- Evidence: client/test/sign-in.test.ts, remote-access.test.ts, tags-sessions.test.ts, signal/functions/test/push-route.test.js.
### 7. Test the feature through UI tools

- [x] Done against Firebase's emulators, not the live project or a real phone
- Reference: implement-change verification; drive the browser with the host's browser skill, such as `geckit:use-browser`.
- Do: run the real app and perform every acceptance condition the way a person would, including error and empty states, and observe each result on screen. State whether the backend was real or stubbed. Fix failures and repeat the failed steps.
- Evidence: Real page, real service code, emulated Google: sign in, presence, push held and released, sign out, delete, expiry (unit), restart, forged sender name dropped.
### 8. Test the final UI

- [x] Done
- Skill: `build-app-ui` (its review checklist); `performance-review` when the repository has it.
- Do: review the connected screens in context: hierarchy, alignment, spacing, consistency with adjacent UI, light and dark themes, keyboard focus, scrolling, target viewport sizes and motion. Fix problems and recheck the affected states. Record anything that could not be checked.
- Not applicable when: the change has no visible UI.
- Evidence: Chat window on sample data in Chrome: desktop light and dark, folded sidebar, every card state, Escape and focus; phone 390 x 844 light and dark. Not seen: Devices row with a name, Android, a real iPhone.
## Result

- Delivery: `account`, `push` and hosting deployed to live `geckit-signal` 2026-12-22 with Alex's approval; app code is local on `main`, not committed
- Checked live: the page reaches Google's account chooser; push reaches Apple (410 BadDeviceToken for a made-up token); a forged sign-in gets 401; anonymous reads of accounts get 403. A full live Google sign-in, presence and Delete account passed with the service's account code. Not yet: the running desktop app, a real phone
- Google sign-in: on in live `geckit-signal` since 2026-12-22, support email support@geckit.app (done with firebase-tools 16.0.1, `deploy --only auth`; 14.27.0 cannot)
- Remaining blockers: Sign in with Apple before an iPhone release
