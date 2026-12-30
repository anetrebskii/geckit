# GeckIt product features

This is the supporting audit. The concise, user-approved feature list is [docs/features.md](features.md).

## Sign assistants in again without a terminal - 2026-12-30 (Stable v1.474.0)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxXELbbAAeLFqJuW57a. Design: [docs/ux/assistant-sign-in.md](ux/assistant-sign-in.md), plan: [docs/plans/assistant-sign-in.md](plans/assistant-sign-in.md), provider contract: [docs/provider-plugins.md](provider-plugins.md#sign-in). Providers gain `account().expiresAt` and an optional `signIn()` (`client/src/main/sessions/provider.ts`, `sign-in.ts`); `SignIns` and `SignInNotices` (`client/src/core/sign-in.ts`) run the sign-in, the sealed page and the notices; channels post through the `said` event (`main/channels/`); the page is `kind: 'signin'` in `signal/functions/secrets.js` and `client/src/viewer/secret.ts`; the sheet is `chat/SignInSheet.tsx`. Claude tmux: `geckit-claude-tmux` commit `b9df37f`. Commit `9912965f`. Tests: `client/test/assistant-sign-in.test.ts`, `desktop-core.test.ts` "offers sign-in", `signal/functions/test/secret-card.test.js`, the tmux library's `test/sign-in.test.mjs`. Verified: full vitest (2693 passed), the built desktop on an isolated home, a real `claude auth login` refusing a wrong code sent from the page on the Firebase emulators, a sign-in card on the live relay and page, both bots on v1.474.0. Unverified: a sign-in completed with a real code, a real channel thread, a completed Codex device sign-in, the warning on Claude Code builds that do not report `loginExpiresAt` (2.1.310 does not).

## Subtasks close before their parent - 2026-12-27 (main, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxWH246UrzkzanW9roX. Design: [docs/ux/close-with-subtasks.md](ux/close-with-subtasks.md), plan: [docs/plans/close-parent-with-subtasks.md](plans/close-parent-with-subtasks.md). The rule is in `Sessions.mark`, `#openSubtasks`, `#goalsMet` and `archive` (`client/src/main/sessions/index.ts`), with `openSubtasks` and `closedStatus` in `client/src/shared/task-links.ts`; the `subtasks` flag goes through `chat:mark`, `chat:markPhone` (`core/application.ts`, `service/remote/access.ts`, `shared/renderer-api.ts`). The window asks in `useChat.mark` and `CloseSubtasks.tsx` (`client/src/renderer/src/chat/`). Manager's note: `skills/manage-worker-lifecycle/references/commands.md`. Tests: `client/test/task-references.test.ts` "closing a task with subtasks". Verified: typecheck, lint, full vitest (2633 passed); the dialog, Escape, Cancel and confirm in `sidebar-preview.html` with a stubbed service, light and dark. Unverified: the running app, the phone, and `geckit sessions mark` has no flag to close with subtasks.

## See which skills an answer used - 2026-12-25 (main, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxWeEVYiTiJ2RJB6p8L. Plan: [docs/plans/skill-tracking.md](plans/skill-tracking.md). Providers report each skill use as a `skill` signal: Claude through `claudeSkills` (`client/src/main/sessions/skill-events.ts`, called from `claude-read.ts`), Codex through `codexSkills` (`codex.ts`), and Claude in tmux from the `geckit-claude-tmux` plugin (commits `135e57a` and `e6c0e08` there). `client/src/main/sessions/skill-history.ts` records the uses per turn with their version, plugin version or sha256, and `Sessions.finishSkills` (`client/src/main/sessions/index.ts`) adds the footer to the turn's final answer; while the turn works, `liveSkills` puts them on the chat row as `skills` (commit `2c7bdf06`). Chips: `SkillsUsed` in `client/src/renderer/src/chat/Transcript.tsx`, under the answer and on the Still working line; pressing one opens its SKILL.md (commit `670af35b`). Tests: `client/test/skill-tracking.test.ts`, `client/test/answer-ratings.test.ts` "skills while a turn works", `client/test/store.test.ts`. Verified: typecheck, lint, full vitest (2624 passed); the working-line chips in `task-checklist-preview.html?skills` in Camoufox, light theme; a skill read recorded live in a Claude in tmux conversation. Unverified: the working-line chips in the running app and a phone build; dark theme. Working-line chips do not open SKILL.md, and skills without a declared version show their full file hash.

## Rate answers - 2026-12-25 (main, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxTudNgzi3ggzTBYWaj. Spec: [specs/047-answer-ratings/spec.md](../specs/047-answer-ratings/spec.md), design: [docs/ux/answer-ratings.md](ux/answer-ratings.md), plan: [docs/plans/answer-ratings.md](plans/answer-ratings.md). The answer record is written at the end of each completed turn by `Sessions.#answered` and ratings by `Sessions.rate` (`client/src/main/sessions/index.ts`), both appended to `ratings.jsonl` in the data folder by `client/src/core/ratings.ts` through `core/runtime.ts`; the call is `chat:rate` (`core/application.ts`, `main/index.ts`, `shared/renderer-api.ts`, `renderer/src/phone.ts`). Thumbs and the measured note: `client/src/renderer/src/chat/RateAnswer.tsx`, drawn in `Transcript.tsx`. Totals: `geckit ratings` (`client/src/cli/index.ts`, `ratingsCommand`). What is stored, for assistants: `skills/read-answer-ratings/SKILL.md`. Tests: `client/test/answer-ratings.test.ts`. Verified: typecheck, lint, full vitest; the thumbs, 👎 reasons, first-rating note, Esc, failure rollback, dark and phone layouts in `ratings-preview.html` in Camoufox. Unverified: the running app after a service restart, a phone build, and speed in the running app. Manager chat answers are recorded but have no thumbs.

## Who is here now - 2026-12-23 (main, not released)

Alex approved the feature list text in Claude session https://claude.ai/code/session_012rPUxX9siL38vRRdASBDfJ. Design: [docs/ux/presence.md](ux/presence.md). The service keeps who is where in memory (`client/src/core/here.ts`, shapes and the face list in `client/src/shared/here.ts`), takes `here:say` from the desktop (`service/application.ts`, `main/index.ts`) and from full devices only (`service/remote/access.ts`), and tells `here:changed`. Each window says its place from `client/src/renderer/src/here.ts`; the faces are `client/src/renderer/src/ui/Here.tsx`, drawn in `Board.tsx`, `Chat.tsx`, `PlacePages.tsx`, `PhoneBoard.tsx`, `PhoneHome.tsx` and `PhoneNav.tsx`. Tests: `client/test/here.test.ts`, `client/test/remote-access.test.ts` "tells full devices who is here and where". Verified: typecheck, lint, full vitest (2578 passed); renderer preview reviewed on desktop and phone in light and dark. Unverified: two real computers, a phone build, and speed in the running app. Rows in the List view carry no mark.

## Export selected text as Markdown - 2026-12-16 (working tree, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxWqBogse2yJT4ePoDx. Export button in the selection bar: `client/src/renderer/src/chat/SelectionBar.tsx` (`exportMarkdown`, file named after the conversation title passed from `Chat.tsx`); the Markdown comes from the tidied selection in `client/src/renderer/src/chat/rich.ts` (`markdownOf`, worked out only on Export); `download` icon in `ui/Icon.tsx`; design `docs/ux/selection-task.md`. Verified: typecheck, lint, and an exported file of a heading, link, nested list, quote, code block and table in the queue preview in Camoufox. Unverified: the Save dialog in the running Electron app; a code block's language is not kept.

## Delete a conversation - 2026-12-05 (main, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxWFSnY8SjwDQPwMjK1. Board card menu and multi-select Delete: `client/src/renderer/src/chat/Board.tsx` with `DeleteChats`; phone row menu: `PhoneBoard.tsx`; conversation More menu: `Chat.tsx`, commit `d373247d` (confirmation drawn at the window root, Escape closes only it). All go through `useChat.remove` and `window.geckit.chat.remove`. Verified: typecheck and lint. Unverified: the final More menu dialog and Escape behavior in the running app.

## Task tags - 2026-11-25 (main, working tree, not released)

Alex approved the feature list entry in Claude session https://claude.ai/code/session_012rPUxWsXTcMRCW46DRYa3G. Design: [docs/ux/task-tags.md](ux/task-tags.md), prototype [docs/design/task-tags.html](design/task-tags.html), spec [specs/038-task-tags/](../specs/038-task-tags/). Implementation: catalog and filter in `Settings.taskTags` / `Settings.tagFilter` normalised in `main/store.ts`; `core/tags.ts` (create, edit, delete, colour rotation) and `shared/tags.ts` (name rules, `matchesTags`, `tagLookup`); ids on the session note in `main/sessions/index.ts`, carried through prepared and planned tasks; service methods `chat:tag`, `tags:edit`, `tags:delete`; renderer `chat/TagPicker.tsx`, `chat/TaskTags.tsx`, `TagChips` in `chat/Tags.tsx`, wired into `Board.tsx`, `Sidebar.tsx`, `PhoneBoard.tsx`, `PhoneInfo.tsx`, `Chat.tsx`, `TaskFilters.tsx` and `Switcher.tsx`; CLI `sessions tag` and `sessions list --tag` in `core/product-sessions.ts`, documented in `skills/manage-worker-lifecycle/references/commands.md`. Tests: `client/test/tags.test.ts`, `tags-sessions.test.ts`, `tags-cli.test.ts`, plus `switcher.test.ts` and `store.test.ts`; full suite 2337 passed. Rendered review on a fake backend in Camoufox at 1440x900 light, 1024x768 dark, 390x844 and 320x568 phone, with keyboard and 200-card performance checks, recorded in [specs/038-task-tags/design.md](../specs/038-task-tags/design.md). Not checked against a running service, a real CLI call or the rebuilt native phone app.

## Manager token economy - 2026-11-19 (working tree, not released)

Spec `specs/037-manager-token-economy/`, prompted by the EntechBot incident (Manager on Claude Max 5x spending the plan with nobody using it). The features.md entry awaits Alex's approval.

- Milestone-only wake: `isMilestone` and `updateLine` in `client/src/main/manager-economy.ts`, used by `observeSessions` in `client/src/main/manager.ts`; a background command ending while its worker keeps working no longer wakes Manager, and updates carry a 120-character task label, never the command text. Tests: `client/test/manager-economy.test.ts`, `client/test/manager.test.ts` "Manager token economy".
- Grouped updates: `groupUpdates` and `mergeUpdates`, delivered as one turn by `#dispatch`.
- Compaction: `compactAt` in `ManagerConfig` (default 240,000, 0 off, 50,000 to 2,000,000) in `client/src/shared/manager.ts`, validated in `Manager.configure`, the CLI patch schema and configuration import; `#maybeCompact` sends `/compact` through `Sessions.compactManager` once per completed turn and restores the durable record on the next message. Assistant contract: `LlmProvider.compacts` and optional `Driver.compact()` (`docs/provider-plugins.md`, Compaction). Setup row "Compact conversation at" (phone "Compact At") and the Compacting state in `client/src/renderer/src/chat/Manager.tsx` and `manager-label.ts`.
- Limit reset: `#limitReset` waits for a real message when only worker updates are waiting, then delivers it first with a reconciliation line; Manager instructions forbid scheduling its own continuation.
- Verified: typecheck, changed-file lint, full vitest (2233 passed); renderer preview reviewed on desktop and phone in light and dark. Unverified: live `/compact` against real Claude Code and Codex CLIs, and a live limit reset.

## Release notes items - 2026-11-17 (Development v1.258.0)

Alex asked to save the week's release notes to the feature list (Claude session https://claude.ai/code/session_012rPUxX3xkeMuaWdDwyQJEJ). Release status was checked with `git merge-base --is-ancestor <commit> v1.258.0` and `gh release list`; v1.258.0 is a Development pre-release, not promoted to Stable.

- Sidebar navigation and computer switching (new entry): design [docs/ux/sidebar-navigation.md](ux/sidebar-navigation.md); commits `ee150e58` (sidebar in Chat, left menu on the phone), `e45c888a` (desktop and phone navigation redesign), `85f2057d` (one client interface for local desktop, remote desktop and phone, spec `specs/034-unified-client-interface/`), `d2de441a` (keep a remote computer's workspace connected) and `a1f0ac42` (Apple-style Computers, Connecting pill), all in v1.258.0. `95812112` (reconnect capsule and opening spinner) is on main after v1.258.0.
- Shortcut result destinations (Scheduled work expanded): design [docs/ux/shortcut-destinations.md](ux/shortcut-destinations.md); commit `b3b4cea6` (`main/shortcut-runs.ts`, `chat/ShortcutDestinations.tsx`, Slack and Discord modules), in v1.258.0. `75fc5f56` records blocked live Discord testing; no live Slack delivery record was found.
- Task checklists and Secrets: status changed from not released to Development v1.258.0, where `228bab21`, `4d103e18` and `1e530366` are included.

## Task checklists - 2026-11-16 (branch feat/task-checklists, working tree, not released)

Alex approved the feature list entry (expanded under Goals and review) in Claude session https://claude.ai/code/session_012rPUxUy8VSKRBjf3xvcuKa. Design: [docs/ux/task-checklists.md](ux/task-checklists.md). Implementation: `shared/checklists.ts` (items, template copy, `itemCondition`, `nextCondition`, `checklistMet`, recheck excluding person items), `main/sessions/index.ts` (`#startChecklist`, `#goalEnded` ticking and `#advance` after a 3-10 s pause, `setChecklist`, schedules and planned tasks), `main/checklists-cli.ts` (`geckit checklists list|show|add|edit|remove`), `main/manager-operations.ts` (`sessions start --checklist|--items`, checklist progress in `sessions list`/`show`, `sessions checklist`; a plain `--goal` starts as a one-item checklist), renderer `chat/TaskChecklist.tsx`, `chat/ChecklistField.tsx`, `ui/Checklists.tsx`, header inspector toggle, More menu and resizable panel in `chat/Chat.tsx`. Skills: `define-checklists`, `manage-conversations`, `manage-worker-lifecycle`, `review-progress-tasks`, `schedule-tasks`. Ordinary task starts also save `--goal` as a one-item checklist. The sessions service saves a typed `/goal` as an item and applies the same Done transition without replacing a multi-item checklist. Tests: `test/checklists.test.ts`, `test/sessions.test.ts`, `test/codex.test.ts` and `test/manager.test.ts`. Rendered review in preview harnesses (light, dark, phone sheet, panel, find bar, More menu, resize by simulated pointer). Not verified: a live Claude or Codex run through every item, the installed phone build, a real mouse drag.

Approval alerts (Alex: "Do all", same session): `awaitingApproval` in `shared/checklists.ts`; `Sessions.#askApproval` sends an asking notice (desktop notification and phone push) unless the conversation is watched, and `setChecklist` clears it when the item passes; `Sessions.approveItem`; `Manager.#checklistApprovals` adds `checklist:<session>:<item>` decisions with one Approve choice, answered through `Manager.answer` (channels reuse the decision path); `manager-status.ts` `workerSaid` and `manager-voice.ts` say "waiting for your approval"; `Tasks.tsx` puts the card in Needs you; `PhoneBoard.tsx` shows the "Approve" tag. Tests: notice raised and cleared in `test/sessions.test.ts`, decision approve/refuse/stale in `test/manager.test.ts`, status line with a secret title in `test/manager-status.test.ts`. A real Telegram, Slack or Discord button press and a real push on the phone are unverified.

No approvals (Alex, 2026-12-09, Claude session https://claude.ai/code/session_012rPUxVRGMb4VzzMtN9wokK: "I don't want to approve tasks anymore", then the same for team changes and person items; list entries approved with "yes"): `core/requests.ts` passes `auto` to `Sessions.request`, which starts every task through `startAll` with no notice; `Sessions.teamRequest` answers itself with Allow; `Sessions.#personTurnEnded` marks the person item `passed` and sets `checklistPending` instead of `approval` and `#askApproval`. `--app` requests still wait, and so do requests of 5 or more tasks (`ASK_FROM` in `core/requests.ts`, asked for by Alex the same day). Tests: `test/requests.test.ts`, `test/team-request.test.ts`, `test/sessions.test.ts` (a task checklist), `test/manager.test.ts`, `test/headless-service.test.ts`. The approval alerts above now apply only to items left in `approval` by an earlier version.

## Secrets and managing them in Settings - 2026-11-15 (working tree, not released)

Alex approved the feature list entry and asked to manage secrets from Settings (Claude session https://claude.ai/code/session_012rPUxUWkyuQ8wmZ7kL5KSt). The link flow and the broker shipped from v1.229.0 (spec `specs/029-secrets-broker/`). Settings management is designed in [docs/ux/secrets.md](ux/secrets.md#managing-secrets-in-settings) and FR-027. Implementation: broker op `update` (`broker/secrets/manager.go` `Update`, `broker/protocol/protocol.go`) changes places, note and lifetime and keeps the value; `Secrets.prepareEntry`, `saveEntry` and `updateEntry` in `client/src/core/secrets.ts` behind `secrets:prepare`, `secrets:save` and `secrets:update`; the form in `client/src/renderer/src/ui/Secrets.tsx` seals the value with `sealFor` before it leaves the window. Checks: Go tests including `TestUpdateKeepsValueAndChangesPlaces`; `test/secrets-broker.integration.test.ts` against a broker built from this tree (add, duplicate refused, kind and This task refused, update keeps the value, old place refused); Settings preview in Chrome for Testing in dark and light, 1280 and 760 px, add, edit, refusals, Escape, Enter, arrow keys and focus return. Not checked in the running dev app, which needs `scripts/broker.sh` and a restart.

Username for website secrets (Alex approved in the same session): `user` in broker metadata (`Meta.User`, `prepare`/`update`, dropped for other kinds), `--user` on `geckit secrets request`, `as <user>` in `secrets list`, a Username field and Password label in Settings for Website, "Signs in as" on the link page, and the use-secrets skill. Integration test covers request, Settings add and update with a user. Link page: "Signs in as" when the agent gave a user, otherwise an optional "Username or email" field (`client/src/viewer/secret.ts`); the relay keeps it next to the sealed value and returns it on collect (`signal/functions/secrets.js`), the broker's `accept` stores it when the prepare had none (`broker/protocol/protocol.go`), and the notice says `as <user>` (`core/secrets.ts`). Integration test `canary-site-typed` covers it. `signal` (function `secret` and hosting) deployed 2026-11-15; the page and relay were checked live (the field shows, save succeeds), but the user reached the list only after a dev service restart, not yet done.

## Background browser preparation - 2026-11-13 (Stable v1.236.0)

Alex explicitly requested installing and configuring the browser in the background while GeckIt is running, without waiting for Settings (Codex session 01a1d56f-1988-7b83-a895-891840ff9774). The existing Test browsers entry is expanded for this requested behavior. Preparation belongs to enabled service startup and enabling browser access, runs outside the service process, reuses the installer and preserves manual profile opening and sign-in. See [UX behavior](ux/browser-profile-management.md#background-browser-preparation-2026-11-13). Implementation: `keepBrowserBridge` in `client/src/main/guide.ts` starts a detached `browser-prepare` CLI worker on enabled startup/toggle-on. `prepareCamoufox` in `client/src/cli/camoufox.ts` shares a configuration lock with explicit browser launches and retains errors in download state. Focused regression checks passed: 65 tests across seven files, including startup without Settings, access off, active worker deduplication, installed-file reuse, error retry and installation progress. Final typecheck, changed-file ESLint and full build passed. The built CLI completed against the existing macOS ARM64 installation without opening a browser. Fresh network installation, real Linux dependency installation and running-service startup remain unverified; the active service was not restarted. Service shutdown now terminates and awaits its preparation worker; disabling access cancels it, and quick off/on restarts only after the previous worker exits. After fixing shutdown cleanup, all nine real headless-service tests and all 11 focused preparation/installer tests passed; final typecheck, changed-file lint and service build passed. The full suite before that fix reported 1,976 passed, 22 skipped, a shutdown cleanup failure (subsequently fixed) and a Telegram attachment-cache timeout under load (passes in the isolated seven-file run). Full lint retains 43 unrelated packaging-script errors.

Delivery follow-up: main commit `211ee3a46f2d4889d6030b45140b76fe861b08f5` is included in [Stable v1.236.0](https://github.com/anetrebskii/geckit/releases/tag/v1.236.0). [Publish](https://github.com/anetrebskii/geckit/actions/runs/43451977111) and [Promote](https://github.com/anetrebskii/geckit/actions/runs/43458188147) both succeeded. The unwrapped `npm run lint` passed; the earlier lint report above came from the command wrapper and does not describe the final CI result. TwinsAI and Entech now run v1.236.0 under their existing service accounts and data paths. Read-only checks confirmed active services, connected Slack, preserved existing projects, no provider startup failures, Camoufox installation markers and no pending/error preparation file. TwinsAI used a checksum-verified packaged Linux bundle with its native addon loaded before activation. Entech used an extension-only Terraform plan: zero added, one changed, zero destroyed. Rollback bundles remain on both VMs. A fresh model smoke prompt was not sent because automatic approval review rejected its external data transmission; real website sign-in and fresh browser installation remain unverified. Entech's deployed version-pin commit `3c8916e` remains local because automatic approval review rejected publication to its separate main branch.

## Managed browser moves to Camoufox - 2026-11-13 (main, not released)

Alex requested replacement of Chrome for Testing with Camoufox without bundled fonts, retaining Settings login, Open, Rename and installation/download behavior, with local changes only. `client/src/cli/camoufox.ts` installs checksum-pinned font-free repacks of upstream browser files; `testing.ts` drives persistent Firefox profiles with native cursor movement; `profile-archive.ts` distinguishes Camoufox archives from old Chrome data. Existing personal Chrome extension access remains. BrowserProfiles and generated browser instructions describe the new backend and first-use installation. Old Chrome data is preserved separately and requires a fresh Camoufox sign-in.

Actual macOS clean install and browser acceptance passed, including local test-server login persistence through restart/rename, live-view controls, website downloads, profile archive transfer and conversation tab ownership. Settings create/edit/Open/Sign in/focus were verified in the real renderer with a synthetic native boundary. Isolated direct-main delivery suite: 1,958 passed, 20 skipped; final opt-in real browser and installer rerun: 5 passed. Typecheck, lint and build passed. Real accounts, paired devices and Linux/Windows runtime remain unverified. Five font-free archives (157-181 MB) are published separately in [geckit-browser-assets](https://github.com/anetrebskii/geckit-browser-assets/releases/tag/camoufox-158.0.1-beta.41-no-fonts.1), with upstream source, licenses, reproducible packaging script and SHA256 manifest. The local GeckIt installer uses those pinned assets; direct-main delivery of the GeckIt migration was subsequently authorized; app release availability remains separate from source delivery. See [verification and distribution evidence](reports/camoufox-migration.md).

## Chrome through GeckIt's own extension - 2026-11-04 (main, not released)

Alex asked for Codex to work with Chrome without MCP, without an Allow prompt each time, with filtering as economical as Claude in Chrome, a local model for `find` (bundled llama.cpp chosen) and a visible cursor; he approved the list entry on 2026-11-04 ("Да") and kept Qwen3 4B over a smaller model for quality. It replaces the MCP-based Codex Chrome bundle of f9aabbc, which was reverted.

Evidence: `client/extension/` (MV3, fixed id `ndoeihcbgkfaajhjeojbhmajkiojkjjp`, cursor overlay per [the cursor UX](ux/chrome-cursor.md)), `client/src/cli/browser.ts` (native host `org.geckit.browser`, folder bridge `~/.geckit/browser/` Codex may write to, `geckit browser` commands), `client/src/cli/find-model.ts` (llama-server with Qwen3 4B Instruct 2507 Q4, 2.5 GB, downloaded on first `find`, word matching until then), `client/scripts/llama.sh`, `BROWSER` in `client/src/main/guide.ts`, `writableRoots` in `client/src/main/sessions/codex.ts`. Checked in Chrome for Testing 131 with the extension loaded: a real `codex exec` in its sandbox and a real `claude -p` (Sonnet) each completed a Hacker News task correctly (open, find, type without submitting, click, text). Measured output: `find` 0.1-0.5 KB, `text` about 4 KB, `read` about 11 KB (200 lines). All 1,515 tests, typecheck and build passed. Not checked: Alex's own Chrome, the packaged app, Linux, the CI llama-server build. Windows is not supported (native hosts are found through the registry there). `find` sees elements and headings, not plain text such as HN points.

Switch, approved by Alex 2026-11-04 ("Делай"): `chromeBridge` in `shared/api.ts` (off by default); `keepBrowserBridge` in `client/src/main/guide.ts`, called by `core/runtime.ts` at start and when the setting changes; `removeBrowserBridge`, `browserBridgeState` and the off message in `client/src/cli/browser.ts`; `fetchFindModel`, `deleteFindModel` and the model state in `client/src/cli/find-model.ts`; `browser:state`, `browser:fetchModel`, `browser:deleteModel` in `core/application.ts` and `browser:openFolder` in `main/index.ts`; `ChromeBridge` in `client/src/renderer/src/ui/SettingsDialog.tsx`, hidden on the phone. [UX](ux/chrome-setting.md). Checked in the settings preview harness with a stubbed bridge, light and dark: off, on and not connected, connecting after Open folder, downloading, failed with Try again, ready, kept and Delete model. `test/browser-bridge.test.ts` covers removal and the guide gating. Not checked in the running app or a packaged build.

Design and animation checks, asked for by Alex 2026-11-04 ("Добавь"): `shot <ref>`, `hover`, `style`, `view`, `record` in `client/extension/background.js` and `client/src/cli/browser.ts`, the guide paragraph in `BROWSER` (`client/src/main/guide.ts`), argument checks in `client/test/browser-cli.test.ts`. Checked in Chrome for Testing 131 on a test page and the settings preview: element shot, hover state, dark and phone emulation and reset, a click recording at --slow 3 (the panel's 300 ms transition over several frames), a hover recording cropped to the button, a recording with GeckIt's pointer. A real `codex exec` and a real `claude -p` (Sonnet, $0.37) each reviewed the Chrome through GeckIt block with these commands and both found the scrollbar shift and the missing fade, which were then fixed. Recording takes about 4 s for 1.8 s of real time. Not checked in Alex's own Chrome.

Toolbar panel, asked for by Alex 2026-11-04 (description, icon, and a click showing what the extension is doing and which tabs it used): `client/extension/popup.html` and `popup.js`, `run`, `save` and the `state` in `chrome.storage.session` in `client/extension/background.js`, the pause flag `paused` in `chrome.storage.local`, the gecko icons in `client/extension/icons/`, written out by `installBrowserBridge` (`?inline` imports declared in `client/src/cli/raw.d.ts`), manifest 1.2.0 with `storage`. [UX](ux/chrome-extension-panel.md). Checked in Chrome for Testing 131 with the extension and host from a scratch home, light and dark: connected, working, paused with the refusal reaching the CLI, the tab list with the changed-view chip and Reset clearing it, a failed command in Activity. `test/browser-bridge.test.ts` checks every file the manifest names is written. Also fixed: `key` and a page-wide `scroll` failed because `undefined` cannot be passed to `executeScript`. Seen while checking, not fixed: after a navigation in a tab `view` still holds, the page can stay in `loading`, and commands that inject into it wait until the host's 60 s timeout. Not checked in Alex's own Chrome.

Profiles and the browser skill, asked for by Alex 2026-11-04 ("Возможно работа с браузером должна быт как скилл..."): `profiles`, `start`, `--profile`, `pickProfile` and `chromeProfiles` in `client/src/cli/browser.ts`, the `profile` event and `reload` in `client/extension/background.js` (manifest 1.3.0 adds `identity`, `identity.email`), `BROWSER`, `BROWSER_SKILL`, `keepBrowserSkills` and `browserPluginFolder` in `client/src/main/guide.ts`, `--plugin-dir` in `client/src/main/sessions/claude.ts`. Found while preparing the store listing in Alex's Chrome: the Aleksandr and ENTech profiles both had the extension and both hosts took requests from the one folder. Checked: `profiles` against Alex's real Chrome profiles (read only), routing tests in `test/browser-cli.test.ts`, guide and skill tests in `test/browser-bridge.test.ts`, and a real `claude -p` (Sonnet, $0.19) with the plugin in Chrome for Testing that loaded `geckit:browser`, ran `profiles`, chose the profile and answered from Wikipedia correctly. Not checked: Codex loading `geckit-browser`, two real profiles at once.

Test browsers, asked for by Alex 2026-11-04 ("стоит ли в geckit browser поддержать работу с chrome testing", then "Реализуй"), list entry approved the same day ("Да"): `client/src/cli/testing.ts` (download of Chrome for Testing Stable, the driver over `--remote-debugging-pipe`, `serveTestLaunches`, `extensionSource` reading the page functions out of `background.js`, `testBrowsersState`, `deleteTestProfile`), `start test:<name>`, `stop`, `profiles`, routing and the shared `serveAsks` and `findIn` in `client/src/cli/browser.ts`, `browser-test` in `client/src/cli/index.ts`, the watcher in `keepBrowserBridge` (`client/src/main/guide.ts`), `browser:openTest` and `browser:deleteTest` in `client/src/core/application.ts`, `TestBrowsers` in `client/src/renderer/src/ui/SettingsDialog.tsx`, the Test browsers part of the skill. [UX](ux/chrome-testing.md). Checked from a scratch home: every command against Chrome for Testing 131 (open, go, text, read, find, style, hover, element and page shots, eval, view and reset, scroll, key, type, real click, a hover recording), `chrome://version` and a Google consent page read, `start` through the launch watcher, `stop` leaving no process, a fresh download of Chrome for Testing 157 (197 MB download, 370 MB unpacked) that then opened a page, and the Settings block in light and dark through a test browser itself. `test/browser-testing.test.ts`; all 1,532 tests, typecheck and lint passed. Not checked: the running app's service starting a driver, the Web Store developer dashboard signed in, Linux. `view` still says Chrome shows a debugging bar, which a test browser does not.

Signed-in test browsers on any computer, asked for by Alex 2026-11-06 ("Implement the spec"), list entry approved the same day ("yes"): spec `specs/025-remote-browser-profiles/spec.md`, [UX](ux/remote-browser-profiles.md), evidence and file map in `specs/025-remote-browser-profiles/verification.md`. Checked with two local headless services paired over the real signaling: `--computer` commands and the refusals for assistants, an account profile made on the other computer only, a sign-in link opening once, pictures and clicks and typing through the view, a cookie kept after a restart; the live view in light, dark, phone and failure states through a preview page. `test/remote-browser-profiles.test.ts`. Committed in 35efcef2, released to the Development channel in v1.188.0. Not checked: a real Linux computer, a real site's sign-in, the link in built phone and desktop apps.

Test browsers that act like a person, asked for by Alex 2026-11-19 (real cursor "should always be used", then the Camoufox choices and "Prepare plan", then the goal "The plan is implemented"); list entry approved 2026-11-19 ("I need everything you just mentioned"): spec `specs/036-real-person-browser/`, UX section "Looking like a person" in [chrome-testing.md](ux/chrome-testing.md). Evidence on macOS 2026-11-19: `specs/036-real-person-browser/fixtures/traces.html` recorded 0 attribute changes, no GeckIt elements or globals, trusted clicks and 23 wheel events across read, type, click, scroll, shot and record; a doubleclick tracker blocked with uBlock Origin and loaded without it; bot.sannysoft.com all ok except the Chrome-object test every Firefox fails; BrowserScan 100% authenticity with every bot row Normal; CreepJS 0% headless and 0% stealth; `geckit:zabookni` opened Instagram signed in. Evidence on Linux arm64 (Debian 12 container with Xvfb, Camoufox 158.0.1-beta.41) 2026-11-19: without Xvfb the start fails with the `sudo apt install xvfb` message; with it the browser runs headed in its own `Xvfb -displayfd`, and none is left after stop; `device.json` made once (1920x1080, 12 cores, en-GB, Europe/Berlin) and a damaged copy refused and left as it was; a page saw `Linux x86_64`, 12 cores, en-GB, Europe/Berlin, WebGL Intel(R) HD Graphics, `navigator.webdriver` false, a microphone and a camera, 131 espeak voices, and 0 GeckIt traces; the tracker was blocked by uBlock Origin; `profiles` showed `server desktop` and `as before (profiles device oldone --desktop)`; `profiles device` gave every message in the contract; BrowserScan said bot detection No with every bot row Normal and 90% authenticity (the missing 10% is the container's Europe/Berlin time zone against a New York VPN address; location matching is out of scope), bot.sannysoft.com passed except the Chrome-object test, CreepJS 0% headless and 0% stealth (13% like headless). The live view pointer was reviewed in `live-view-preview.html` in light, dark and phone layouts; end to end on a person-started test browser on macOS, the sign-in tab's frame carried no pointer before GeckIt acted, `{x:1160,y:51}` after GeckIt hovered Done, none 3.2 s later, the same point after a second hover, and none once the person moved their own mouse. Code: `client/src/cli/hidden-page.ts`, `launch.ts`, `launch-settings.ts`, `desktop-identity.ts`, `virtual-display.ts`, page functions in `client/extension/background.js`.

## Employees and conversation memory - 2026-11-01 (working tree)

Alex explicitly requested named roles, human portraits, task assignment/filtering, requested access to earlier assigned chats, managed instruction updates and Manager delegation, then approved implementation with "делай". The feature-list entry covers this working-tree implementation only. Catalog editing is desktop; assignment/filtering/role and history inspection share desktop/phone contracts. Current assignment defines history membership. Per Alex's later correction, task cards show only the assigned employee portrait at bottom right, with identity in a tooltip and no assignment action; unassigned cards show no placeholder. Roles and transcripts are not automatically appended to task messages.

Evidence: `client/src/shared/employees.ts`, `main/employees.ts`, session assignment/history and note persistence, `main/guide.ts`, read-only `cli/employees.ts`, authenticated Manager operations, renderer employee components, Settings and board/phone integration. Native tests exercise real temporary files/reload and Unix socket/subprocess CLI with substituted providers; actual renderer review uses synthetic IPC. All 1,438 tests/101 files, typecheck, package lint, desktop and mobile builds passed. Light/dark review covered 1440×900, 1024×768 and 390×844. [UX](ux/employees.md), [design](../specs/018-employees/design.md), [verification and boundaries](../specs/018-employees/verification.md).

Assigned tasks, approved by Alex 2026-11-01 ("делай"): `EmployeeTasks`, `TaskSummary` and `employeeTasks` in `client/src/renderer/src/employees/Employees.tsx` list an employee's sessions from `chat.everyone` grouped by `columnOf` (In progress, To do, Done, Archived) with a column filter, project tint, `ago` time and a Working/Blocked mark; the card and the Settings pane (`ui/EmployeesSettings.tsx`, two columns with open-task counts per roster row) show them, and a press opens the task through `chat.open`, closing Settings first (`SettingsDialog` `employeeChat`). Checked in the employees renderer fixture with synthetic IPC, light and dark, desktop and phone sheet: opening a task, saving a new employee, avatar picker, empty catalog. Typecheck, renderer lint and all 1,438 tests passed. Not checked in the installed or dev app.

Team, approved by Alex 2026-11-01 ("Да"): `client/src/renderer/src/employees/Team.tsx` is the page opened by `TeamButton` in the top bar (`chat/Board.tsx`) or the `geckit-team` window event (`openTeam` in `employees/Employees.tsx`, listened for in `chat/Chat.tsx`); the Settings section and `ui/EmployeesSettings.tsx` are gone. `EmployeeCardAssign` puts the assignment menu on the card portrait, `EmployeeAssignment` is the single header chip. `employees/shortcuts.tsx` draws an employee's shortcuts with Run and the timetable switch; `Shortcut.employeeId` (`shared/api.ts`) is honoured by `main/shortcuts.ts` (run assigned to the owner, archived owners skipped, `resumeOwned` on restore) and grouped in `chat/ShortcutList.tsx` and `main/tray.ts`. CLI writes are in `Employees.command` (`main/employees.ts`, `cli/employees.ts`); from a conversation they wait for the `team-request` card (`chat/TeamRequest.tsx`, `Sessions.teamRequest`). Checked in the employees renderer fixture with synthetic IPC and shortcuts, light and dark, desktop and 390x844 phone: card assignment, Team roster, No employee and Give to, Run creating an assigned task, timetable switch, archived owner, header chip into Team. Typecheck, lint and all 1,452 tests passed (`test/employees-team.test.ts`, `test/team-request.test.ts`). Not checked: the menu bar menu, the Allow card in a live conversation, CLI against the running app, a real phone.

Packaged builtin guide sync is covered in isolated configs. Source Claude and Codex use separate guides in development app data without altering installed instructions. Codex thread options carry a generic guide pointer alongside the effective project developer instructions; disabling the guide restores those instructions. Isolated native Codex protocol checks accepted thread start and returned the expected config baseline; resume/fork behavior is covered by substituted RPC tests. Live model recall, live Manager choice, real phone pairing, SSH memory and third-party library instructions remain unverified. Active app/conversations were not restarted; no release, commit, push or PR is claimed.

Source paths shown as code rather than links refer to files inspected in the source working tree that are not included in this documentation publication. Released provider-library availability and proposed context-item attachment remain qualified below.

Reviewed on 2026-10-04 against the live [homepage](https://geckit.app/), its expanded workflow FAQs, the [Kanban page](https://geckit.app/claude-code-kanban-board/), and the source inventory below. The live pages were read in Chrome because the web retrieval tool could not access the domain.

GeckIt gives a person one place to supervise work across AI conversations, projects and computers, and to intervene from their phone. The underlying assistants generate answers, reason, use tools and enforce their permission rules. GeckIt's contribution is how that work is organized, reached, scheduled, supplied with input and handed back to the person.

## Manager threads and channel labels - 2026-11-05 (branch feat/manager-threads, not released)

- Threads: `client/src/main/manager.ts` keeps the GeckIt thread at the top of `manager.json` and others in `threads`; `thread()`, `label()`, `close()`, per-thread error, recovery and decisions. Tests: `client/test/manager.test.ts` "Manager threads".
- Ownership and following: `sessions follow --id` and `sessions unfollow --id` in `client/src/main/manager-operations.ts`; notes `managerThread`, `managerUntracked`, `labels`; one tracking thread per worker, follow refused while another thread tracks it (2026-11-10) in `client/src/main/sessions/index.ts`, which Search also matches.
- Channels: `manager(thread)`, `label()` and the `answer` event in `client/src/main/channels/channel-api.ts` and `channels.ts`; built-in Slack over Socket Mode in `client/src/main/channels/slack.ts`. Tests: `client/test/channels.test.ts`.
- Telegram: one thread per chat from `client/src/core/runtime.ts`; its settings moved from the Manager settings in Team to Settings > Channels (`TelegramRow` in `client/src/renderer/src/ui/Channels.tsx`). Tests: `client/test/manager-ui.test.ts` "Channels settings"; reviewed in the settings preview, light and dark, connected and with Manager off.
- UI lines: `managerTrace()` in `client/src/renderer/src/chat/Request.tsx`, drawn in Properties in `Chat.tsx`, phone cells in `PhoneInfo.tsx`.
- Window: `Threads`, `Work`, `threadView` and `threadOrder` in `client/src/renderer/src/chat/ManagerChat.tsx`; the thread's conversation row comes as `conversation` in `ManagerThread`. Tests: `client/test/manager-ui.test.ts` "Manager threads in the window"; reviewed in `manager-preview.html?threads`, desktop light and phone dark.
- Window toolbar, tasks and Stop tracking (2026-11-15): `Tasks`, `Details` and the toolbar in `client/src/renderer/src/chat/ManagerChat.tsx`; Stop tracking is `Manager.unfollow` in `client/src/main/manager.ts`, served as `manager:unfollow` (desktop RPC and phone call). Reviewed in `manager-preview.html?threads` (fixture `unfollow`, `?unfollowFails`), desktop dark and light 1440x900, dark 860x700, phone dark and light. No unit test for `unfollow` yet; live service path unverified.
- Watching without a card: `confirmation()` in `client/src/main/manager-operations.ts` no longer asks for `sessions attach`; capabilities mark attach, follow and unfollow "no product confirmation"; the Manager instructions say to attach only when asked. Tests: `client/test/manager.test.ts` "attaches and follows an existing worker without a product card" and the capabilities assertions.
- Slack thread context: `earlier()`, `after()` and the one-at-a-time event chain in `client/src/main/channels/slack.ts` (`conversations.replies` from the last message sent). Tests: `client/test/channels.test.ts` "a mention partway down a thread".
- Channel status: `threadActivity()` and `StatusMessage` in `client/src/main/manager-status.ts` (the workers the thread tracks only, with their stand line and running background jobs, secret-looking titles as "a task", edits at most every 3 s; since 2026-11-10 deleted while Manager works on a message and posted again below what Manager sends through `after()`, wired in `telegram.ts` `notify`, `channels/slack.ts` and `channels/discord.ts`); `manager` (`received` / `working`) on each thread from `#threadView` in `client/src/main/manager.ts`; the `status` event in `channels.ts`; Slack `chat.postMessage` / `chat.update` in `slack.ts`; Telegram silent `sendMessage` / `editMessageText` in `ManagerTelegram.progress()`, fed from `client/src/core/runtime.ts`. Design `docs/ux/channel-status.md`. Tests: `client/test/manager-status.test.ts`, `client/test/channels.test.ts` "one status message per stretch", `client/test/telegram.test.ts` "Telegram status message".
- Not verified live: Slack, Telegram and the running app.

## Discord channel - 2026-11-07 (branch feat/discord-channel, not released)

- Channel: `createDiscord()` in `client/src/main/channels/discord.ts`, built in through `BUILT_IN` in `client/src/main/channels/channels.ts`. Gateway v10 with intents GUILDS, GUILD_MESSAGES, DIRECT_MESSAGES and MESSAGE_CONTENT, heartbeat with jitter, resume on `resume_gateway_url`, op 7 and op 9, backoff 1 to 30 s, fatal close codes 4004 and 4010 to 4014 reported with their fix.
- Places: a mention in a text channel starts a thread on the message (`POST /channels/{id}/messages/{id}/threads`, 1 day archive); keys are the thread id or `dm:<channel>`; allow list, chosen channels (a thread counts by its parent), direct messages on or off, the shared token check (`containsSecret`, Discord bot tokens added in `slack.ts`), earlier thread messages for Manager, mentions off (`allowed_mentions.parse = []`), answers cut at 2000 characters, files named not passed.
- Questions: buttons (up to 25, `custom_id` a hash of the decision id and choice index) checked against the allow list, the thread key, the stored message id and the open decision; deferred update (type 6), then `@original` edited with who chose what; refusals ephemeral (flag 64); answered or cleared questions lose their buttons.
- Idempotency: per-process seen message and interaction ids, `seen:<key>` snowflake per thread and history boundaries, kept in the channel's store across restarts.
- REST: `discordApi()` waits `retry_after` on 429 up to three times, retries 5xx and network errors twice, names 401 and 403 plainly.
- Setup: optional `inspect` in `ChannelModule` (`channel-api.ts`), `Channels.inspect()`, `channels:inspect` in `core/application.ts`, `main/index.ts` and `shared/renderer-api.ts`; `inspectDiscord()` reads `/users/@me`, `/oauth2/applications/@me` (intent flags 1<<18, 1<<19), `/users/@me/guilds`, `/guilds/{id}/channels` and `/users/{id}`. UI `client/src/renderer/src/ui/DiscordSetup.tsx`, styles under `.discord-*` in `styles.css`, design `docs/ux/discord-channel.md`, guide `docs/discord.md`.
- Tests: `client/test/discord.test.ts` (gateway identify and resume, fatal intent close, thread and DM isolation, allow list and refusals, chosen channels, duplicate and replayed events, button binding, chunking, attachments, missing thread permission, earlier context, rate limit, inspect), `client/test/channels.test.ts` (built in, not removable, inspect), `client/test/headless-service.test.ts`.
- Renderer: `settings-preview.html?section=channels&channels=on&discord=new|ready|nointent|empty|refused|failed|connected|reconnecting|offline` checked in Chrome, light and dark, 900 and 560 px wide.
- Not verified live: a real Discord bot, server and the running app.

## Product feature list

### Conversation export and continuation - 2026-10-29

Implemented on local branch `feat/conversation-export`, not released. User approved the Markdown-export and new-chat workflow with "Супер. Сделай это", then requested "Следом, сделай возможность копирования без отправки сообщения в чат".

- Portable formatter: `client/src/shared/conversation-export.ts`; complete available normalized items, safe Markdown fences, metadata, deterministic overview and image bytes/references. Upstream compaction or shortening is explicitly qualified.
- Persistence and provider-neutral continuation: `client/src/main/conversation-export.ts`; private app-owned UTF-8 files, existing SSH upload, enabled/host-compatible target validation and existing guarded session send. Historical tools/goals are not replayed or activated.
- Source read: `Sessions.snapshot` in `client/src/main/sessions/index.ts`; reads full main-side history, independent of phone pagination.
- Prepared copy: `Sessions.prepare`, `preparedDraft` and `savePreparedDraft` persist an app-owned dormant card and editable initial prompt with target settings. Copying does not create a provider thread, start/send a turn or enqueue runnable work. Reopening restores the saved draft; explicit Send enters normal guarded sending. The independent Create and send action retains immediate continuation.
- Desktop and phone entries/dialog: `Chat.tsx`, `Composer.tsx`, `PhoneNav.tsx`, `ConversationTransfer.tsx`; desktop entry is a branch icon beside microphone/Send, phone entry stays in the conversation menu. Main IPC, preload and phone allowlist expose the same contract.
- Evidence: `client/test/conversation-export.test.ts`, snapshot/prepared-copy lifecycle and guarded-send regressions in `sessions.test.ts`, real Notes disk-reload/write-failure tests in `store.test.ts`, and phone bridge regression. Full suite: 1397 tests pass; typecheck/lint and desktop/phone builds pass.
- Real local builtin Codex check: preparation and actual Notes reopen made zero native launches/creates/sends; one explicit Send with `gpt-6.1-sol` read the Markdown file and returned the exact canary absent from the inline prompt. Its actual native history was exported into a second persistent unsent copy with no further inference. Disposable harness and result are recorded in [verification](../specs/017-conversation-export/verification.md); no production settings or active app were changed.
- Browser fixture uses actual Chat/preload/styles with synthetic Electron boundaries: `client/test/browser/conversation-export/README.md`. After initial browser restrictions, native Safari reviewed actual renderer desktop/phone light/dark layout, keyboard/focus, text scrolling, export error/retry, loading/pending lock, no-send copy, reload persistence and explicit Send with synthetic boundaries. Mandatory review remains partial: prototype phone, unavailable catalog, creation/send failure/retry and backdrop checks were blocked when the Safari window disappeared (`cgWindowNotFound`). Physical phone, other live providers and live SSH transfer remain unverified; no SSH hosts are configured and the host/test-folder question is pending. See [verification](../specs/017-conversation-export/verification.md).

These are product workflows, rather than individual model capabilities. "Site" means the workflow is described on the live website. "Code" means it appears in the inspected source but is absent or only briefly mentioned on the homepage; it does not establish release availability.

| GeckIt feature | What it gives the person | Evidence |
|---|---|---|
| Cross-project work board | See conversations from multiple projects and assistants together, with In progress, In review and Done | [Site: board](https://geckit.app/#board) |
| Attention and review tracking | Identify which conversation is working, needs an answer or is ready to review; open it from a card or notification. In the working tree, on Windows the count of conversations waiting is on the taskbar icon, the window flashes for a question, and a sound can be turned on | [Site: board](https://geckit.app/#board), [working tree](#attention-on-windows---2026-10-13) |
| Card organization | Drag, reorder, move/hide/delete several conversations, group completed work by day, keep favorites or switch to List. In the working tree, show one column on its own, open a conversation below the board, or let a quiet conversation's process go without hiding its card | [Site: Kanban page](https://geckit.app/claude-code-kanban-board/), [board layout](#board-layout---2026-10-13), [letting go](#letting-a-process-go---2026-10-13) |

| Project scopes and profiles | Narrow the whole workspace to chosen projects, or keep work and personal projects apart | [Site: profiles](https://geckit.app/claude-code-kanban-board/) |
| Cross-conversation search | Recover a past decision by searching conversation content without remembering its project | [Site: search](https://geckit.app/claude-code-kanban-board/) |
| Goals connected to task state | Set/view/edit the task's completion condition and see its completion reflected on the board; native goal execution remains the assistant's responsibility | [Site: demo](https://geckit.app/), [code](../client/src/renderer/src/chat/Composer.tsx) |
| Work queues and priority | Leave several follow-ups, drag to reorder them on desktop or phone, edit/cancel them, cap simultaneous work and use board order to prioritize waiting tasks. Message reordering is present in the current working tree | [Code: queue](../client/src/main/sessions/index.ts), [composer](../client/src/renderer/src/chat/Composer.tsx), [phone bridge](../client/src/renderer/src/phone.ts) |
| Delegation and task handoffs | Turn a queued message into another conversation, or review tasks an assistant proposes to start; retain parent/child links | [Code: requests](../client/src/renderer/src/chat/Request.tsx), [CLI](../client/src/cli/start.ts) |
| Recovery after closing | Identify interrupted conversations and selectively continue them; retain pending messages | [Code: recovery](../client/src/renderer/src/chat/CutOff.tsx) |
| General questions apart from work | Ask without adding a project task to the board; keep a question or let it expire | [Site: Ask](https://geckit.app/claude-code-kanban-board/), [code](../client/src/renderer/src/chat/Questions.tsx) |
| Saved prompts and schedules | Turn repeated work into a shortcut, run it from desktop/phone/tray, or schedule it while GeckIt is open | [Site: shortcuts](https://geckit.app/#more) |
| Reusable phrases | Build a follow-up from saved phrases without retyping frequent instructions | [Code: composer](../client/src/renderer/src/chat/Composer.tsx) |
| Screen recording to task | Show a problem and narrate it, then turn the captured words/frames/video into a question or project task | [Site: recording](https://geckit.app/#more), [code](../client/src/main/plans.ts) |
| Spoken work control | Speak a request to start, message, stop or mark work; review the interpreted actions before they run | [Site: Say it](https://geckit.app/#more), [code](../client/src/main/orders.ts) |
| Correct selected text anywhere | Invoke grammar, improvement, translation or explanation without copying text manually into a separate AI chat; restore/copy the result | [Site: Correct](https://geckit.app/#more) |
| Dictation into other applications | Speak where the cursor is and paste the transcription back; also import audio and keep transcription history | [Site: Transcribe](https://geckit.app/#more), [code](../client/src/renderer/src/panel/Transcribe.tsx) |
| Remote Claude work over SSH | Run work on several servers using existing SSH setup; show local and remote tasks on the same board | [Site: hosts](https://geckit.app/#hosts) |
| Remote-run continuity | Keep host work running while the laptop sleeps or disconnects and catch up after reconnection | [Site: hosts](https://geckit.app/#hosts) |
| Phone supervision | See tasks, start work, reply to conversations and answer pending permissions from an iPhone | [Site: phone](https://geckit.app/#phone) |
| Phone access to working files | Open files/folders from a conversation on the phone, including files on a connected host | [Site: files](https://geckit.app/#phone) |
| Phone access to localhost | Open development pages on the phone through the paired computer, including forwarded host links | [Site: localhost](https://geckit.app/#phone), [code](../client/src/main/hosts/forward.ts) |
| Mac control from the phone | Handle a browser/OS dialog that needs a person by viewing the Mac and controlling its pointer/keyboard | [Site: control](https://geckit.app/#phone) |
| Encrypted phone connection and notices | Pair by QR, reach the computer over WebRTC and receive attention notices without a GeckIt conversation-storage service | [Site: pairing](https://geckit.app/#phone), [code: push](../client/src/main/push.ts) |
| Work records available to agents/CLI | Read sessions, board moves and linked work; let agents request new tasks using GeckIt's own command | [Code: CLI](../client/src/cli/index.ts) |
| Pluggable assistant workspace | Add independent assistant libraries while retaining GeckIt's board, phone, scheduling and input workflows | [Code: libraries](../client/src/main/sessions/plugins.ts); main integration on 2026-10-08 |

The first 24 workflows are supported by the inspected website/source. The library workflow was extracted from `feat/agent-vpn` into main on 2026-10-08, independently of the paused VPN feature. GitHub/Linear context-item attachment remains a proposal and is excluded from this current product list. Builtin Codex is local-only; the remote-work claims above concern Claude Code.

## What the previous list misclassified

| Underlying assistant capability | GeckIt's contribution |
|---|---|
| Model answers, reasoning and tool execution | Display and navigation in a shared workspace |
| Manual/Auto/Plan behavior and safety decisions | Controls for the provider's modes and an interface for requests that reach the app |
| Model catalog and reasoning levels | Selection controls; reported metadata and account visibility |
| Native goal execution | Editable completion condition and connection to board state |
| MCP tools, browser tools and Claude Remote Control | Connection selection/management and integration controls |
| Assistant background agents/commands | A discoverable list with output and stop/clear controls |
| Native transcript persistence | Read/resume/search integration and GeckIt's own card metadata |
| AI text transformation and speech recognition | Global invocation, selection/cursor handling, recording/import, clipboard, history and result review |

These integrations belong in a compatibility or interface appendix. They should not be presented as evidence that GeckIt adds reasoning, coding, tool use or model intelligence.

## Website analysis

The hero states the product category and attention problem clearly: a board covering both assistants and every project, with replies available from the phone. The demo ties task creation, another conversation's approval and review state into a workflow. The board page strengthens that with bulk actions, search, profiles and List view.

The strongest product evidence is in Hosts and Phone. Host continuity is a concrete outcome: remote work survives a sleeping/disconnected laptop. Phone screenshots show the intervention itself: pressing a Mac browser button, viewing a changed file and opening a development page. Those are more useful feature descriptions than a catalog of model controls.

The weaker part is the Conversations section: its bullets mix navigation with familiar assistant operations such as file mentions, images and model choices. Read in isolation, that section can make the app sound like another chat interface. The rest of the page supplies the missing product context.

Several substantial workflows receive little attention or none: editable work queues, board-based scheduling priority, selective restart recovery, assistant-requested task handoffs and reusable phrases. Screen recording and schedules are present, but grouped far down the page after the policy section. A product summary should give them explicit workflow descriptions rather than treating every keyboard control as another feature.

The website's principal benefits are supervising parallel work, intervening away from the desk, continuing remote work through disconnection and starting repeatable work with less input. These are analysis of the demonstrated workflows, not claims of measured productivity gains.

## Detailed interface and implementation inventory

The following appendix retains the source-level coverage from the original inventory. It includes inherited capabilities exposed by GeckIt and supporting behavior; it is not a second list of GeckIt-specific product benefits.


Checked on 2026-10-04 against the current checkout, including uncommitted changes. This is a source inventory, not a runtime acceptance test or a claim that every feature is in the installed release. Features are grouped by what the person can do; implementation details and bug fixes are not counted separately.

Evidence: README, the renderer/main IPC contract and handlers, desktop and phone components, main-process modules, UX documents, specifications, and available Git history across local refs. The semantic-search catalog has no GeckIt index, so this inventory uses direct source reads. Some UX files still say `draft` despite having corresponding code; a document's status alone was not treated as proof of implementation.

### Board and projects

Sources: [Board](../client/src/renderer/src/chat/Board.tsx), [Sidebar](../client/src/renderer/src/chat/Sidebar.tsx), [Projects](../client/src/renderer/src/chat/Projects.tsx), [Hidden conversations](../client/src/renderer/src/chat/HiddenChats.tsx), [settings contract](../client/src/shared/api.ts).

- One Kanban board for conversations across projects and enabled assistants.
- In progress, In review and Done columns; blocked state and working, waiting, unread, failed and limit indicators.
- Drag cards between columns and reorder In progress; move cards to the top or bottom.
- Done conversations grouped by date.
- Cards show title, project, assistant state, recent reply, goal, collected links and background activity.
- Select several conversations with Cmd/Ctrl-click or Shift-click; move, hide or delete together.
- Switch between Board and List; retain the chosen view.
- List grouping by project or time; collapse groups and resize the sidebar.
- Favorites at the top of the list, with numbered keyboard access.
- Add or forget local project folders; include conversations from nested folders under their parent project.
- Filter to all projects, one project or a selection; keyboard project picker.
- Persistent project colors and project tags.
- Named profiles containing sets of projects, applied to the board, search, new tasks and shortcuts.
- Hidden-conversation browser, grouped by folder, with reasons, older results, restore to board and add-folder-as-project actions.

### Conversations and input

Sources: [Chat](../client/src/renderer/src/chat/Chat.tsx), [Composer](../client/src/renderer/src/chat/Composer.tsx), [Transcript](../client/src/renderer/src/chat/Transcript.tsx), [Prose](../client/src/renderer/src/chat/Prose.tsx), [Preview](../client/src/renderer/src/chat/Preview.tsx), [session drivers](../client/src/main/sessions/index.ts).

- New task with project, prompt, assistant, mode, model and optional goal.
- Open a conversation over the board or beside the list; rename it.
- Resume conversations started outside GeckIt from supported native assistant history.
- Streaming answers, progress updates, thinking, tool activity, command output, changed-file links and permission/question cards.
- Expand tool details and grouped steps; read assistant-produced images.
- Render formatted text and code; copy answers with text and HTML formatting.
- Paste or drop images, add photos on phone, remove pending attachments, and enlarge/zoom pictures.
- Mention project files or folders with `@`; drop files and carry files to SSH projects. The desktop Composer paperclip opens the native file picker with multiple selection and uses the same file handling as drag and drop. The phone photo picker still accepts images.
- Bring back previous messages with Up/Down.
- Dictate directly into the composer, with language switching and stop/cancel controls.
- Save a short message as a reusable phrase; insert several phrases into a draft and edit/remove them in Settings.
- Stop the current answer and retry an unsent message.
- Compact the conversation through `/compact`, with confirmation in the composer.
- Find within a conversation and navigate matches.
- Switch recent conversations with Ctrl+Tab, move to previous/next, or use numbered favorites.
- Open project GitHub repository, file and web links from conversation controls.

### Goals, queues and recovery

Sources: [Composer](../client/src/renderer/src/chat/Composer.tsx), [sessions](../client/src/main/sessions/index.ts), [lineup](../client/src/main/lineup.ts), [CutOff](../client/src/renderer/src/chat/CutOff.tsx), [goals UX](ux/chat-goals.md), [queue UX](ux/conversation-queue.md).

- Set, view, edit or clear a goal in an open project conversation on desktop and phone.
- Keep working toward a goal; native goal updates are reflected in the conversation and card.
- Move completed work to In review automatically; expose blocked goal state.
- Queue multiple follow-up messages while an assistant works.
- Send a selected queued message into active work through "Send now" on desktop or phone. Main implements builtin Codex `turn/steer` and builtin Claude next-priority input through optional [Driver.inject](../client/src/main/sessions/heard.ts), [atomic queue delivery](../client/src/main/sessions/index.ts), [composer](../client/src/renderer/src/chat/Composer.tsx) and the phone bridge. Delivery failure retains the message; pending delivery locks competing queue actions. Existing API v1 libraries without the method keep normal queue behavior. The independent Codex example is rebuilt with steering; the external tmux implementation and deterministic tests are preserved in [its reviewable patch](claude-tmux-steer.patch). This describes main source support; released installers and installed external-library versions must be checked separately. Requested explicitly by Alex on 2026-10-09.
- Edit queued text without losing its place or pictures; cancel a queued message.
- Delegate a queued message to a new conversation, with or without existing history where the provider supports it.
- Limit conversations working at once: six by default, or no limit.
- Queue new tasks when slots are full; board order determines which waiting conversation goes next.
- Retain queued messages across application restarts.
- Detect work interrupted by GeckIt closing; show affected cards and offer selective Continue on startup.

### Search and general questions

Sources: [Switcher](../client/src/renderer/src/chat/Switcher.tsx), [search](../client/src/main/sessions/search.ts), [Questions](../client/src/renderer/src/chat/Questions.tsx), [asked](../client/src/main/asked.ts), [PhoneQuestions](../client/src/renderer/src/chat/PhoneQuestions.tsx).

- Search conversation titles, project/folder names and text said in conversations.
- Open search with Cmd/Ctrl+K in Chat or the global search shortcut from another application.
- Navigate results by keyboard and open the matching conversation.
- Ask a general question outside any project, kept off the task board.
- List general questions separately, including working/waiting/unread state.
- Delete ordinary questions a day after their last answer; keep selected questions indefinitely.
- Show remaining retention time and keep/delete swipe actions on phone.

### Assistants, models and account information

Sources: providers (`client/src/shared/providers.ts`), provider contract (`client/src/main/sessions/provider.ts`), [Claude](../client/src/main/sessions/claude.ts), [Codex](../client/src/main/sessions/codex.ts), [Status](../client/src/renderer/src/chat/Status.tsx), ProviderUsage (`client/src/renderer/src/chat/ProviderUsage.tsx`).

Assistant status update (2026-10-08, current working tree): desktop compact summaries cover every enabled assistant independently; the phone Tasks footer opens all accounts in a sheet. Plan, program version/installation, every reported quota and reset time remain in details. Claude SSH usage retains account grouping and disconnected last-measured labels. Evidence: `chat/AssistantStatus.tsx`, `chat/accounts.ts`, `chat/Status.tsx`, `chat/PhoneBoard.tsx`, `test/accounts.test.ts`, [UX](ux/assistant-status.md), [design and visual review](../specs/004-assistant-status/design.md). No released installer or device deployment is claimed.

- Builtin Claude Code and Codex on the person's own signed-in subscription; select which assistants are enabled.
- Choose the assistant for a new conversation; existing conversations keep their provider identity.
- Manual, Auto and Plan modes, mapped to the provider's own permissions.
- Choose models from the provider's catalog; show unavailable models with their reason.
- Choose supported Codex reasoning effort.
- Show account/sign-in state, installed CLI version and installation source.
- Show plan limits, quota windows and reset times, including measurements for connected hosts.
- Show conversation context usage/capacity and reported cost, distinguishing API-equivalent and billed values where provided.
- Show Git branch and checkout changes in the status bar.
- Choose the model and supported reasoning level directly in the composer.
- Codex Chrome connection picker and persistent local names are present in the uncommitted tree.
- Claude Remote Control can continue a conversation through claude.ai or the Claude app.
- Hand over a supported conversation to a terminal using the provider's resume command.
- Builtin Claude Code and Claude Code (tmux) from its provider library appear as separately enabled assistants. The library runs Claude account, model and native-history operations from its own copy of GeckIt's Claude code and reads plan limits from `/usage` in its own tmux session every 15 to 30 minutes; its GeckIt session IDs are distinct. Existing conversations remain associated with the assistant they use.

Claude tmux history correction (2026-10-08, current working tree): shared Claude transcripts do not establish ownership by the tmux assistant. Its board, search and Hidden results require a GeckIt-created or explicitly restored tmux conversation, using namespaced saved notes and active GeckIt session state. Builtin Claude retains its external-history behavior. Evidence: `Sessions.list`, `Sessions.search`, `Sessions.hidden` and tmux history regression cases in `client/test/sessions.test.ts`; [visibility rules](ux/provider-libraries.md#claude-tmux-conversation-ownership). Transcript and note deletion are not part of this correction. Native full-window light/dark, keyboard, scrolling and viewport verification was unavailable because Computer Use access to GeckIt was denied.

Builtin Codex is local-only in the current provider definition. SSH support must not be advertised as builtin Codex support. MCP, browser integration, Remote Control, history branching and other optional operations depend on the selected provider's capabilities.

### Provider libraries

Sources: [SettingsDialog](../client/src/renderer/src/ui/SettingsDialog.tsx), plugins (`client/src/main/sessions/plugins.ts`), provider author guide (`provider-plugins.md`), standalone Codex example (`examples/codex-provider/README.md`).

Provider libraries and the independent external-provider example were extracted into main on 2026-10-08. Source support does not establish availability in a released installer. The integration excludes Agent VPN settings, admission gates and native routing. Validation passed: 668 tests, typecheck, source/test lint, desktop/mobile builds and the independent provider example test. Light/dark fixture review and keyboard/scroll checks are recorded in [Libraries UX](ux/provider-libraries.md#integration-verification); native runtime profiling and released-installer availability remain unverified.

- Install several independent assistant libraries from public GitHub repository URLs.
- Every installed library adds its own assistant entry and can be enabled or disabled without replacing a builtin or other library; select it for new conversations.
- Validate manifests, provider contract and prebuilt entry points during installation.
- Display library identity, repository and update state in Settings > Libraries.
- Show load errors for installed libraries and offer Reinstall from the same GitHub repository when the provider ID and source are known. Reinstallation validates the replacement before swapping it in and preserves the failed copy if loading fails.
- Automatic update checks at startup and every 24 hours; manual Check now.
- Stage and validate updates, then apply them in Settings without restarting. Active turns finish on the old code; the next message resumes with the new version.
- Confirm removal, move the installed copy to Trash and remove it from new assistant choices; restart unloads existing code.
- Retain conversation notes and native history after library removal.
- Support provider-specific account quotas, cost, model information and pricing.
- Configure generated GeckIt instructions for providers.
- Provide a standalone Codex Mirror example and a documented provider/Driver contract.
- Supply AI-readable build guidance through `geckit instructions providers` and `geckit instructions app`.

### Commands, background jobs and task handoffs

Sources: [shell](../client/src/main/sessions/shell.ts), [Tasks](../client/src/renderer/src/chat/Tasks.tsx), [tasks reader](../client/src/main/sessions/tasks.ts), [Request](../client/src/renderer/src/chat/Request.tsx), [CLI start](../client/src/cli/start.ts).

- A message starting with `!` runs a command in the project and retains its output with the conversation.
- Send input to a running command; stop it or open an interactive command in a terminal.
- Put a long-running command in the background with Ctrl+B.
- List background commands, watches and helper agents; show status and output/helper transcript, stop active work and clear finished entries.
- Let an assistant request new conversations through `geckit start`, singly or in batches of up to 20.
- Review requested tasks, select which to start, add individual notes or a reply, start all or refuse.
- Track parent/child conversation links and request outcomes.
- Carry provider/title/project choices through task handoffs, including explicit provider requests.

### Saved prompts and schedules

Sources: [ShortcutList](../client/src/renderer/src/chat/ShortcutList.tsx), [PhoneShortcuts](../client/src/renderer/src/chat/PhoneShortcuts.tsx), [shortcut runner](../client/src/main/shortcuts.ts), [schedule](../client/src/shared/schedule.ts), [tray](../client/src/main/tray.ts).

- Saved prompts with name, project, goal, assistant, mode, model and supported reasoning choice.
- Create a shortcut from an existing conversation's initial prompt and settings.
- Run from Chat, the menu bar/tray or phone.
- Daily, weekday, weekly and custom cron schedules; enable/pause timetables.
- Show next run, previous run and its conversation.
- Edit/delete shortcuts and run manually without changing the timetable.
- Skip an automatic run if the previous run is still working.
- Timetables run while GeckIt is open; the phone manages the paired computer's schedules.

### Correct

Sources: [Correct](../client/src/renderer/src/panel/Correct.tsx), [correction runner](../client/src/main/correct.ts), [correct session](../client/src/main/correct-session.ts).

- Pick up selected text from another application with Cmd/Ctrl+C then D, or type/paste text into the panel.
- Grammar, Improve, Translate, Explain and Custom instruction actions.
- Choose an enabled correction assistant and model.
- Configure native and second languages for language-sensitive actions.
- Copy the corrected result automatically; restore the prior text with Undo.
- Keyboard access to correction actions.
- Keep correction work out of the normal project board.

### Dictation and transcription

Sources: [Transcribe](../client/src/renderer/src/panel/Transcribe.tsx), [Voice](../client/src/renderer/src/voice/Voice.tsx), [dictate](../client/src/renderer/src/dictate.ts), [transcribe](../client/src/main/transcribe.ts), [Whisper](../client/src/main/whisper.ts).

- Dictate into another application with Cmd/Ctrl+Alt+V; stop and paste, or cancel.
- Record microphone audio in the Transcribe panel, with duration and input-level display.
- Select a microphone.
- Import or drop audio/video files for transcription, including MP3, MP4, M4A, WAV, WebM, Ogg, FLAC and AAC when the platform decoder supports them.
- Retain transcription history with source, time and duration; copy or delete entries.
- Run Whisper locally without an API key.
- Download the speech model on first use, show progress, resume/retry interrupted downloads and verify the completed file.
- Choose dictation language; phone can choose iPhone recognition or the paired computer where supported.

### Screen recording, screenshots and spoken control

Sources: [Record](../client/src/renderer/src/voice/Record.tsx), [recording plans](../client/src/main/plans.ts), [recordings](../client/src/main/recordings.ts), [orders](../client/src/main/orders.ts), [PhoneRecord](../client/src/renderer/src/chat/PhoneRecord.tsx), [PhoneSay](../client/src/renderer/src/chat/PhoneSay.tsx).

- Record the screen while explaining a problem with Cmd/Ctrl+Alt+R.
- Transcribe speech and extract timestamped frames; keep a video file available to the assistant.
- Review the words/frames; Ask about the recording or turn it into a task with project and goal.
- Fill the New task form from a recording.
- Capture a screenshot of the screen under the pointer into a task or question via a global shortcut.
- Import an iPhone screen recording/video and send its words, frames and video through the paired computer.
- Say it with Cmd/Ctrl+Alt+G or phone: start tasks, send messages, stop/open/delete conversations or mark their state.
- Show recognized words and proposed actions; execute after the person agrees.
- Discard unused recording files; clean up retained recording videos older than a week at app startup.

### SSH hosts

Sources: [Hosts](../client/src/renderer/src/chat/Hosts.tsx), [host manager](../client/src/main/hosts/hosts.ts), [SSH transport](../client/src/main/hosts/ssh.ts), [host runs](../client/src/main/hosts/run.ts), [host disk](../client/src/main/hosts/disk.ts), [forwarding](../client/src/main/hosts/forward.ts).

- Add, rename, edit, connect, reconnect, disconnect or remove SSH hosts.
- Offer hosts from the person's SSH configuration; use their SSH agent, config and jump hosts.
- Check host reachability and assistant readiness; offer the host installation action.
- Answer password, passphrase, verification-code and host-key trust requests inside GeckIt; remember/forget encrypted passwords.
- Browse host folders and add remote projects alongside local projects.
- Run supported assistant conversations and commands remotely.
- Keep remote runs alive across network drops, closed lids and app restarts; reattach after reconnect.
- Mirror remote transcripts incrementally and retain last listings for disconnected hosts.
- Read/search cached remote conversations and hidden conversations while disconnected.
- Forward localhost links from the host through SSH to the computer, including phone access through the paired computer.
- Show host labels, connection state, running-work counts and per-host plan usage.
- On phone, browse remote folders and answer host prompts through the paired computer; host management remains on desktop.

### Phone companion (iPhone and Android) and remote computer control

Sources: [PhoneHome](../client/src/renderer/src/chat/PhoneHome.tsx), [PhoneBoard](../client/src/renderer/src/chat/PhoneBoard.tsx), [phone bridge](../client/src/renderer/src/phone.ts), [pairing](../client/src/shared/pairing.ts), [Screen](../client/src/renderer/src/chat/Screen.tsx), [control](../client/src/main/control.ts), [FileView](../client/src/renderer/src/chat/FileView.tsx), [local pages](../client/src/main/local-page.ts), [push](../client/src/main/push.ts).

- Enable Phone on the computer, scan its QR code, renew the pairing code and connect over WebRTC.
- Pair with/select computers in the phone app.
- Tasks, Questions, Search and Settings tabs; waiting/unread indicators.
- Browse the board by status, project/profile, favorites and date; open conversations and change their status.
- Start tasks/questions, send messages/images, stop work and edit goals.
- Answer permission requests, assistant questions and task-start requests.
- Search conversations and manage profiles, projects, hidden conversations, phrases and shortcuts.
- View assistant/model/account/context information and background jobs.
- Cache previously loaded state, reconnect and load conversation tails before earlier history; fetch older items, grouped tool details and images on demand.
- Browse the paired computer's folders to add projects.
- Open linked files and folders in the phone file viewer.
- Open the computer's localhost web pages inside the phone app; requests, redirects and cookies go through the computer. WebSocket/hot reload does not cross this bridge.
- View the computer's screen, zoom/pan and use Look or Control mode.
- Control the computer's pointer as a trackpad: clicks, multiple clicks, right-click, drag and scroll.
- Type on the computer and send modifier keys, Escape, Tab and arrows from the phone; a Windows computer's keys read Ctrl, Alt, Win and Shift.
- Remote pointer/keyboard control is implemented for macOS (`osascript` over CoreGraphics) and Windows (`main/control-windows.ts`: one PowerShell running `userData/phone-hand.ps1` over `SendInput`, per-monitor DPI aware, text typed as Unicode whatever the layout); not on Linux. On Windows it cannot press in windows run as administrator or in the UAC prompt, and where a policy or antivirus stops PowerShell compiling it (Constrained Language Mode, AppLocker) the phone is told Windows would not let it, after three quick failures, for a minute at a time.
- Receive encrypted push notices when attention is needed away from the Mac, and open the relevant conversation (iPhone only; Android has no push yet).
- Android app (`mobile/android`, working tree, built as an APK, not in Google Play): pairing by QR or a `geckit://` link, the board and conversations, sending, dictation heard by the phone or the host, the computer's screen and control, localhost pages through the computer, and screen recordings with frames and their words heard by the host; Android's Back closes what is open last; Android 8 and later.
- Phone-specific appearance, dictation and consent settings.

### Files, settings, notifications and distribution

Sources: [open with](../client/src/main/open-with.ts), [SettingsDialog](../client/src/renderer/src/ui/SettingsDialog.tsx), [store](../client/src/main/store.ts), [updates](../client/src/main/updates.ts), [Consent](../client/src/renderer/src/ui/Consent.tsx), [Welcome](../client/src/renderer/src/chat/Welcome.tsx), [local data](../client/src/main/local-data.ts), [README](../README.md).

- Open conversation files with system defaults or chosen applications; persist rules by extension or wildcard.
- Open With for one file and Show in Finder/folder.
- Light, dark and system appearance; remembered window bounds and sidebar width.
- First-start setup for projects and permissions; keyboard-shortcut reference and tips.
- Enable/disable individual global shortcuts, useful when installed and Local copies coexist.
- Desktop notifications for completed work and in-app notices from other conversations.
- Shared, persisted settings across windows and reload of external settings-file changes.
- Optional analytics consent; redacted error preview with Never, Later and Send; separate phone consent.
- Automatic/manual updates, Stable and Development channels, download progress and restart after working conversations finish.
- Desktop packaging for macOS Apple Silicon/Intel, Windows and Linux; iPhone companion sources.
- Development copy uses separate `geckit-local` data and CLI, with initial settings/notes copied from the installed app and phone disabled initially.

### Command-line interface and migration

Sources: [CLI](../client/src/cli/index.ts), [start](../client/src/cli/start.ts), [migration](../client/src/main/session-migration.ts), [generated guide](../client/src/main/guide.ts).

- `geckit sessions`: list conversations; filter by today, elapsed time, project, provider, state or favorites; JSON includes creation and board-move history.
- `geckit show`: read conversation text and history, with ID-prefix matching, last-N and JSON forms.
- `geckit start`: request one task or a batch from JSON/stdin, with project, title, goal and provider; report started, queued or refused outcomes.
- `geckit linked`: inspect parent/child tasks and request outcomes.
- `geckit migrate-codex`: transfer GeckIt metadata for Claude conversations already imported by Codex, preserving titles, status, dates, visibility, links, favorites and board order; dry-run and backup. This command migrates metadata, not conversation content itself.
- `geckit instructions providers|app`: self-contained build guidance.
- Generated GeckIt guides for enabled assistants, individually configurable in Settings. The command itself is written as `~/.geckit/bin/geckit`, a shell script; in the working tree, on Windows a `.cmd` beside it as well, and the application there listens on a named pipe rather than a socket file ([working tree](#the-command-line-on-windows-2026-10-19-working-tree)).

### Proposals and historical differences

- Context items specification (`specs/003-context-items/spec.md`): planned GitHub/Linear/custom context search, issue labels attached to tasks/messages, reusable past selections, named projects containing several folders, context plugins, credential handling/cache and expanded project/provider CLI. No matching context-item implementation is present in the inspected contract, handlers or renderer. These are proposed features, not current assistant libraries.
- API-key correction/transcription settings from older versions are explicitly removed by [store migration](../client/src/main/store.ts). Current builtin correction uses the signed-in assistant; desktop speech uses local Whisper.
- Older architecture docs describe Claude alone, or incorrectly describe Codex as Claude's stream-json process. Current code has separate Claude and Codex drivers; use the current provider definitions for support claims.
- Earlier phone designs used a Shortcuts tab; current code uses Questions and opens shortcuts from Tasks/Settings.
- Claude Code (tmux) and Codex Mirror are optional library assistants, not builtin assistants shipped unconditionally.

### History checked

The reachable local Git history begins at the 2026-09-30 root snapshot. It is not a complete record of earlier releases. Local refs extend beyond the checked-out HEAD; entries on another ref do not prove the checkout contains them.

| Date | Commit | Relevant change |
|---|---|---|
| 2026-09-30 | `e33f94b`, `c7ffd9a` | Board/list rendering and search/menu selection performance |
| 2026-09-30 | `700ace6` | Previous/next navigation over the board |
| 2026-09-30 | `c948be2` | Interactive command handling after `!` |
| 2026-10-01 | `d576b9f` | Codex support on desktop and mobile |
| 2026-10-01 | `241ca23` | Codex correction and assistant controls |
| 2026-10-01 | `3c73ddd` | Assistant guides moved to Settings |
| 2026-10-01 | `b310735` | View/edit Codex goals in chat |
| 2026-10-01 | `4cf835b`, `d287fad` | Task-start feedback and mobile task/question controls |
| 2026-10-02 | `6a9e158`, `ce10a1b`, `8a05c19` | External settings reload, Codex terminal commands, mobile visibility |
| 2026-10-03 | `2430494`, `238a956` | Progress/final distinction and unloaded Codex thread recovery |
| 2026-10-03, other local refs | `eb46124`, `ce8c76e` | Provider/title inheritance for handoffs and turn-scoped progress |

No application code was changed for this inventory. Runtime behavior, installed-app versions, hosted services and App Store/TestFlight availability were not reverified.

## Plugin diagnostic logs - 2026-10-09

Alex explicitly requested plugin logging for all current plugins. The source adds a scoped logger to API v1 library factories, per-library JSONL files under `userData/provider-logs`, ordered asynchronous writes, redaction, nonfatal failures and 2 MiB current/previous file rotation. Host loading and `limits.host.*` events identify app requests; plugin events identify backend activity separately. Updated Claude tmux audits actual `/usage` submission, skip reasons, sent-message counters and cooldown times. Codex Mirror records actual rate-limit RPC outcomes. OpenCode + Ollama records cached capacities and transport/turn outcomes. Normal instrumentation excludes prompts, replies, tool arguments, credentials and backend bodies.

Evidence: [logger](../client/src/main/sessions/plugin-logs.ts), [factory API](../client/src/main/sessions/plugin-api.ts), [loader](../client/src/main/sessions/plugins.ts), [guide](provider-plugins.md#local-diagnostic-logs), [UX](ux/plugin-logs.md), [spec and verification](../specs/008-plugin-logs/), and both maintained provider examples. The published external tmux, OpenCode + Ollama and Codex Mirror sources also implement logging. Files are inspected locally; there is no new app viewer or upload. This is source support, not a released/installed app claim.

## Assistant status overview - 2026-10-08

Alex requested design and implementation for all enabled assistants on desktop and mobile. In the working tree, independent labeled desktop summaries and the phone Tasks Assistants disclosure open shared account details. The overview preserves each assistant identity, reports missing information explicitly, and keeps Claude host account grouping and disconnected measurements. Plan, CLI version/installation and every reported quota are available in details; opening status does not switch the conversation assistant.

Evidence: `client/src/renderer/src/chat/AssistantStatus.tsx`, `Status.tsx`, `PhoneBoard.tsx`, `docs/ux/assistant-status.md`, `specs/004-assistant-status/`. Validation results are recorded in that feature's design handoff; this does not establish released installer availability.

## Settings-only limits and compact queued send - 2026-10-09

Phone Kanban correction (2026-10-12, working tree): Alex again requested removing the restored mobile limits footer. `chat/PhoneBoard.tsx` no longer imports or renders `AssistantStatus`; `chat/PhoneSettings.tsx` retains its assistant summary and full details sheet. Desktop status is unchanged. See the 2026-10-12 revision in `docs/ux/assistant-status.md` for UI and build verification.

Alex requested a smaller Send now control and account limits only in Settings. The working tree uses a send-arrow icon (spinner during delivery) with the existing accessible action label, a 24px desktop control and 44px phone target. Desktop and phone board footers, phone high-usage alerts, model-details quota sections and conversation-info account limits are removed. Settings > Assistants > Account and limits opens the shared account details for builtin providers, libraries and Claude host accounts. Conversation context and actionable provider failures remain on the conversation.

Evidence: `chat/Composer.tsx`, `chat/AssistantStatus.tsx`, `chat/Chat.tsx`, `chat/PhoneBoard.tsx`, `chat/PhoneInfo.tsx`, `chat/PhoneSettings.tsx`, `ui/SettingsDialog.tsx`, and `styles.css`. UX revisions: [queued send](ux/send-queued-now.md#revision---2026-10-09), [Settings-only limits](ux/assistant-status.md#revision---2026-10-09-limits-in-settings). This supersedes earlier footer-placement descriptions for the working tree; no installed/device release is claimed.

## Letting a process go - 2026-10-13

Anton asked for a way to end a finished conversation's process without hiding or deleting its card, as closing a terminal would. In the working tree the card menu on the board and the row menu in the sidebar offer "Let the process go" while a process holds the conversation, no turn or background task is running, and Remote Control is off; it does what the ten quiet minutes do, sooner. The card stays, the conversation on disk is whole, and the next message takes it up again from the tool's file. The summary sent to the window now says whether a process holds a conversation (`held`), and says so again when one is let go, by hand or by the quiet time.

Evidence: `client/src/main/sessions/index.ts` (`handOver`, `held` in the list), `client/src/shared/api.ts` (`letsGo`), `chat/Board.tsx`, `chat/Sidebar.tsx`, `chat/useChat.ts`, `client/test/sessions.test.ts`, `docs/ux/let-go.md`. Tried by hand on Windows 11 from the source; this is source support, not a released-app claim.

## Attention on Windows - 2026-10-13

Proposed by Anton, who works on Windows with many conversations open. In the working tree, on Windows the count of conversations waiting for the person is drawn over the Chat window's taskbar icon, the window flashes in the taskbar for a notice while it is behind another (Settings, General: for questions by default), and a sound can be chosen for a notice on every platform (off by default). The defaults keep the notices as they were; the Mac's Dock and the phone are unchanged.

Evidence: `client/src/main/overlay.ts`, `client/src/main/index.ts`, `client/src/main/windows.ts`, `client/src/renderer/src/ui/SettingsDialog.tsx`, `client/src/shared/api.ts`, tests `client/test/overlay.test.ts` and `client/test/notices.test.ts`, UX in [attention on Windows](ux/windows-attention.md). Tried by hand on Windows 11 from the source; not on macOS or Linux. This is source support, not a released/installed app claim.

## Board layout - 2026-10-13

Proposed by Anton, who works on Windows with many conversations open. In the working tree the board gains a Columns control in the top bar (every column, or In progress, In review or Done alone across the board, its cards as tiles), and a button in an open conversation's head that opens conversations below the board instead of over it, the board kept as a strip across the top whose lower edge is dragged. Every default keeps the board as it was; the phone is unchanged.

Evidence: `client/src/renderer/src/chat/Board.tsx`, `Chat.tsx`, `styles.css`, `ui/Icon.tsx`, `ui/Shortcuts.tsx`, `client/src/shared/api.ts`, `client/src/shared/order.ts`, tests `client/test/board-columns.test.ts`, UX in [board layout](ux/board-layout.md) and the [views revision](ux/views.md#revision---2026-10-13-the-columns-control). Tried by hand on Windows 11 from the source. On macOS, the actual renderer was reviewed in a browser with native IPC fixtures in light and dark themes; native app UI inspection was unavailable. Alex tested the isolated desktop build and requested a larger resize target. The target is now 20 px tall with a visible center grip and immediate hover feedback; offset grabs and double-click reset were verified. Linux UI was not reviewed. This is source support, not a released/installed app claim.

## VPN IP check and session error retry - 2026-10-11

Alex requested this feature and then requested a separate Settings tab. Working-tree implementation adds disabled-by-default public IP checking, canonical exact IPv4/IPv6 lists, atomic policy saves and explicit fail-closed explanations. Computer settings apply to phone session requests. Main gates session creation/resume, messages, queued dispatch/injection, permission answers and automatic grants, mode escalation, goals, task handoffs/delegation, restart/reattach and Remote Control. Failed checks retain the operation for deliberate Try again. Cancelling the check prevents late dispatch; queue edit/cancellation preserves identity. Provider errors offer continuation through Try again, while Stop retains Continue. Unrelated drafts and attachments survive retry.

Evidence: `client/src/main/vpn-ip.ts`, `shared/vpn-ip.ts`, `main/store.ts`, `main/sessions/index.ts`, `main/index.ts`, `ui/VpnIpSettings.tsx`, `ui/SettingsDialog.tsx`, `chat/PhoneSettings.tsx`, `chat/Transcript.tsx`, `chat/Composer.tsx`, `chat/useChat.ts`, preload and phone bridge. Tests: `client/test/vpn-ip.test.ts`, `store.test.ts`, `sessions.test.ts`, `requests.test.ts`, `transcript.test.ts`. [Approved UX](ux/vpn-ip-guard.md), [prototype](design/vpn-ip-guard.html), [design and verification](../specs/009-vpn-ip-guard/verification.md).

Periodic protection, approved with "implement it" and then made automatic under the main VPN IP check flag on 2026-10-11, adds one immediate/ten-second shared check while owned work is active. Silent successes do not broadcast session lists. Failure interrupts supported active drivers, requests background/Remote Control stops, pauses native Codex goals and parks existing queues. Held recovery survives late provider finishes and restart; started work continues without prompt replay, known unsent operations retain exact content, expired cards are removed and Try again stays disabled through pending recovery. Native pause acknowledgement precedes explicit fresh-check/resume; cancellation prevents late dispatch. Evidence: `client/src/main/sessions/vpn-monitor.ts`, `sessions/{index,codex,provider}.ts`, `shared/api.ts`, `ui/VpnIpSettings.tsx`, and `test/{vpn-monitor,sessions,codex,store,transcript}.test.ts`.

Send again correction: resolve the selected saved message before IP checks and queue persistence; renderer preserves unrelated draft/photos. Five added session regressions cover busy queue payloads, refusal/retry, restart and legacy recovery; full suite passes 827 tests. Accepted queued retries now hide only their original Send again action; cancellation restores it. Queue/provider-history identity reconciliation prevents duplicate copies and stale retry actions after successful resend and reopening. Full suite passes 831 tests. See verification for component-review and live-hook limits.

This verifies the GeckIt computer via family-specific ipify probes and does not establish every destination route, verify SSH-host egress or guard selected-text correction/account lookups. Polling and supported-provider interruption cannot prevent traffic between checks. SSH/offline host and native control failures remain best effort, not guaranteed immediate termination. Automated fakes and isolated real-component previews were used; installed app, device/VPN and release availability are not claimed.

Single-switch correction (2026-10-11): VPN IP check automatically enables active-work monitoring/stopping. Removed independent Settings field/control; legacy false is discarded on load/write. Evidence: production policy in main/index.ts, store migration, master-on/off integrations in test/store.test.ts and shared VpnIpSettings desktop/phone component. Full 828 tests and desktop/mobile builds pass; full-window light/dark desktop and phone review recorded in specs/009-vpn-ip-guard/verification.md. Local phone build is a development snapshot; paired desktop must load the updated backend separately.

### Lookup recovery (2026-10-14, working tree)

Alex requested the Claude VPN plugin improvements in GeckIt too. The shared verifier now gives each required family three attempts inside the original ten-second deadline: ipify, Amazon HTTPS (IPv4) or icanhazip HTTPS (IPv6), then ipify again. Per-attempt cancellation bounds even an unresponsive transport. A stable-policy valid mismatch rejects immediately and cancels the other family; unavailable verification still blocks. Existing policy revalidation, disabled behavior, fresh sends and shared periodic cadence remain. Existing electron-log application logs retain failed attempts, endpoint, family, elapsed time, network error code/message, recovery and final exhaustion; first-attempt success stays silent, log failure cannot alter the result, and response bodies are excluded.

Evidence: `client/src/main/vpn-ip.ts`, `client/test/vpn-ip.test.ts`, updated service disclosure in `ui/VpnIpSettings.tsx`, [UX](ux/vpn-ip-guard.md#lookup-recovery---2026-10-14) and [verification](../specs/009-vpn-ip-guard/verification.md). Focused VPN tests pass 66 cases. Types, full npm lint and desktop/mobile builds pass. The full suite passes 940 tests across 71 files. An initial file-watcher timing failure passed in isolation and in the final full run. Actual Settings components were inspected in Chrome: light desktop 1440x900, dark desktop 1024x768, light phone 390x844, dark phone 320x844; disclosure wrapping, keyboard save, validation and Escape/reopening passed using a fixture native settings boundary. No active app restart or installed-device verification is claimed.

Main integration verification: isolated delivery contains only the eight VPN files; 941 tests across 71 files, types, full lint and desktop/mobile builds pass on current remote main. The extra test comes from an upstream settings change. Reviewed VPN implementation/component files match the earlier snapshot.

### Computer Use app-access remembering (2026-10-14, working tree)

Alex approved the conversation-scoped UX revision with "Implement it". Recognized empty `cua_repl` app-access confirmations show Decline, Allow once and Allow for this session on desktop and phone; Escape cancels. Alex requested this direct session action instead of the initial checkbox. Explicit remembered acceptance caches exact server, mode, message, schema and metadata in one live driver; subsequent identical requests receive `accept` with empty content without a card. Allow once remains one-time. Other apps, changed requests, already-visible concurrent cards and other conversations retain independent approval. Completed turns keep the choice; Stop, interrupted completion, disconnect, driver end/replacement and app restart clear it. No persistent grant or reviewer bypass is introduced.

Evidence: [UX](ux/codex-mcp-approvals.md), `client/src/shared/elicitation.ts`, `client/src/main/sessions/codex.ts`, `client/src/renderer/src/chat/Elicitation.tsx`, `client/test/elicitation.test.ts` and `client/test/codex.test.ts`. The focused protocol/form suite passes 105 tests; the full suite passes 926 tests across 71 files. Typecheck, direct `eslint src test`, desktop build and phone build pass. Initial browser review was blocked; browser access recovered and the actual renderer preview was verified on desktop/phone in both themes, including all three actions, identical repeats, keyboard/focus, cancellation and scrolling. Preview native/provider APIs are fixtures; real Mail integration remains unverified. No release, installation or active-session restart is claimed.

Main delivery verification, October 14: isolated snapshot contains only this task's nine files. All 921 tests across 71 files, typecheck, direct source/test lint and desktop/phone builds pass. One initial settings file-watch timeout passed separately and on the full-suite rerun. Earlier 926-test verification included unrelated concurrent checkout changes, excluded from this delivery.

### Commands after / and Clear on the board (2026-10-16, working tree)

Anton found that typing / in a conversation offered nothing, and that Clear, confirmed, only closed the conversation on the board. A skill sent as `/name` already ran: a recorded `claude -p --input-format stream-json` 2.1.300 turn with a project skill answered as the skill said. What was missing was the list. The `system/init` line names everything that may follow a / (`slash_commands`, with `terminal_slash_commands` for those only a terminal runs); `claude-read.ts` passes them on the `started` signal, without the terminal-only ones and the tool's own `_` names, and `main/commands.ts` keeps the last list per project in `userData/commands.json`. A project the tool has not started in gets the last list from anywhere, less the skills and commands that list's project keeps in its own `.claude` folder. The composer offers them like files after @: at the very start of a message, filtered by what is typed (a name that starts with it first, then one that holds it, in the tool's order); Tab or Enter puts one in, Enter on a name typed out in full sends it, Escape puts the list away until more is typed. Codex offers none. On the board a new conversation is no conversation shown, so Clear now opens New task in the cleared conversation's project, as the phone already did.

Evidence: `client/src/main/commands.ts`, `client/src/shared/commands.ts`, `client/src/main/sessions/claude-read.ts`, `client/src/renderer/src/chat/Composer.tsx`, `client/src/renderer/src/chat/Chat.tsx`, `client/test/commands.test.ts` and the new cases in `client/test/claude-read.test.ts`. Typecheck and `eslint src test` pass; the full suite passes 939 tests, with the same four failures in untouched tests as on `main` on this Windows machine with a Russian locale. By hand on Windows 11 from the source, beside the installed copy: / lists the project's skills first, `/comm` leaves three, Tab puts `/commit ` in the field, and Clear confirmed on a docked conversation opens New task in its project. The list in that run was the one recorded from the tool, put in place by hand, since no message was sent there; a list read from a live start is covered by the reader test only. Not tried: macOS, Linux, a host, the phone.

### The command line on Windows (2026-10-19, working tree)

Anton wanted `geckit start` from another program on Windows, where it could not work: `keepGuide` wrote no command there ("left with the guide alone until there is one it can run"), and `asked.ts` listened on `userData/geckit.sock` as a path, which Node on Windows refuses (`listen EACCES`), so even a command written by hand was told GeckIt is not running. Now `cli/endpoint.ts` names the meeting point for both sides: the socket file as before, and on Windows the pipe `\\.\pipe\geckit-<folder name>-<hash>`, the hash of the data folder as written in any case or slashes, since pipes are one namespace for the whole machine and a name cannot carry a person's name in another alphabet; nothing is removed from disk for a pipe. `guide.ts` writes the shell script on every platform, with forward slashes in the paths since Git Bash, which Claude Code runs on Windows, reads a backslash as an escape, and on Windows a `geckit.cmd` beside it for cmd and PowerShell: `setlocal` keeps its variables out of the shell it ran in, a path under the profile is written as `%USERPROFILE%` and the rest, which cmd expands itself in the console's code page, and a `%` elsewhere is doubled. `cliPath` says the path with forward slashes for the same reason; a path with a space in it is quoted in GECKIT.md, and the permission that lets `geckit start` through without a card knows a quoted path and one that begins with a drive letter. Codex on Windows runs PowerShell, so its guide names the `.cmd` and sends a batch from a file instead of a heredoc. `migrate-codex` sends its request at once and migrates here when nothing listens, since a pipe is not a file to look for.

Evidence: `client/src/cli/endpoint.ts`, `client/src/main/asked.ts`, `client/src/main/guide.ts`, `client/src/cli/index.ts`, `client/src/cli/migrate.ts`, `client/src/main/sessions/index.ts`; tests `client/test/endpoint.test.ts`, the launcher and Codex cases in `client/test/guide.test.ts`, the Windows and quoted paths in `client/test/requests.test.ts`, and `client/test/cli-codex.test.ts` now listening where the command connects, so it passes on Windows too. Typecheck and `eslint` pass; the suite passes 982 tests, with the same three failures in untouched tests as on `main` on this Windows machine. By hand on Windows 11 from the source, beside the installed copy: the dev copy listens on `\\.\pipe\geckit-geckit-local-<hash>` and writes `geckit-local` and `geckit-local.cmd`; `sessions --today` answers through both, from Git Bash, cmd and PowerShell, and cmd's variables are as they were after the batch; `start` reaches the application and is answered by it (here with "not one of your folders", since the conversation asked from belongs to the installed copy's board, so the request card itself was not seen); against a folder with no GeckIt it says GeckIt is not running. Not tried: macOS, Linux, Codex, a host, a profile with a space or another alphabet in its name.

## Manager and personal Telegram bot - 2026-10-17 (working tree)

Current app-chat scope supersedes the historical Telegram-only and read-only inspection restrictions below: see [Manager chat in the app - 2026-11-05](#manager-chat-in-the-app---2026-11-05-working-tree).

Alex requested a first version after the spec/UX/UI handoff. Following the latest correction, Manager conversation and decisions are Telegram-only. Desktop Settings provides assistant/model selection, automatic or approval-based delegation, bot pairing/status and pause/retry/restart/disable recovery. No Desktop/phone Manager chat or backing-session navigation is exposed; current and archived backing sessions are hidden from ordinary discovery, history and routes. Ordinary managed workers remain accessible. Manager is a special session on any enabled builtin/library provider; workers use explicit enabled provider routing (task override, project preference, global default), with disabled/host-incompatible selections blocked without substitution. All registered projects across profiles are included.

Manager instructions require CLI administration and delegated deep work; normal provider tools, authentication and permissions remain. No universal tool sandbox is claimed. The session submits validated literal requests to the authenticated GeckIt CLI for project/file/provider-preference and managed-worker operations. Capability discovery names unsupported advanced settings and remote file operations. A dedicated user-owned Telegram bot uses protected local credentials, private pairing plus exact desktop confirmation, sender authorization, delayed-message decisions and durable uncertainty handling. Disabling Manager revokes Telegram access.

Evidence: `client/src/main/manager*.ts`, `main/telegram*.ts`, special-session creation/context, shared contracts, CLI/native/preload/phone bridges and `chat/Manager*.tsx`. [Specification and design](../specs/011-manager-telegram/design.md), [UX](ux/manager-telegram.md), [implementation verification](../specs/011-manager-telegram/verification.md). The final integrated suite passes 1,041 tests across 76 files; typecheck, lint and Desktop/mobile production builds pass. Provider-specific creation/models, confirmed replacement/recovery and delayed outcomes are tested with Codex RPC and library fixtures. Offline runtime tests, real temporary persistence/CLI socket checks and actual renderer fixtures are distinguished from live integration in the verification record. No real provider task, bot token/Telegram account, native credential store or installed device flow has been verified. This is local working-tree support, with no release or publication claim. The updated Telegram-only feature-list entry awaits Alex's response; this evidence does not add a proposal as released support.

### Telegram native approvals and setup - 2026-10-19 (working tree)

Alex requested Telegram approval for the displayed Computer Use request, repaired empty message spacing and a better bot setup flow. The paired private account can now answer supported managed-worker and current Manager native permissions, plans, listed question choices and empty elicitation, including exact live-session Computer Use remembering. Native request identity, ownership, enabled providers, lifecycle and VPN checks remain authoritative; stale/duplicate/revoked answers do not grant access. Typed/URL/error/oversized forms retain explicit GeckIt handoff without buttons. `/status` refreshes current requests. Reproducible blank-output and chunk-edge paths are normalized; the screenshot's raw historical message was unavailable. Settings guides official BotFather creation, masked token entry, pairing and exact account confirmation, with an existing-bot shortcut and cancellation/recovery. Shared bot routing needs a hosted service; none is deployed.

Evidence: `main/manager-approvals.ts`, `telegram-text.ts`, `manager.ts`, `telegram.ts`, `sessions/index.ts`, native wiring and actual `chat/ManagerTelegram.tsx`. [UX amendment](ux/manager-telegram.md#telegram-approvals-and-guided-setup---2026-10-19), [verification](../specs/011-manager-telegram/verification.md#telegram-approvals-formatting-and-guided-setup---2026-10-19). All 1,074 tests/80 files, typecheck, lint and Desktop/mobile builds pass. Fake Bot API plus real Sessions/injected drivers and Codex RPC fixtures establish contract behavior; production renderer reviewed in both themes and two window sizes. Live Telegram/provider/Mail/native credential-store and installed app flows remain unverified. Source-only changes; no restart, installation, commit, push or release. Feature-list inclusion awaits Alex's response.


### Desktop Manager inspection - 2026-10-19 (working tree)

Alex requested access to the Manager session from the bottom bar. A deliberate Desktop entry now opens a read-only view of the actual current provider-backed transcript, assistant/model/ID and live status, with Settings recovery. This supersedes the earlier absence of all Desktop inspection; Telegram remains the task/approval channel. Opening preserves the worker/draft and starts no work. Disabled retained history, empty/error/retry, live loading and session replacement are handled. Ordinary discovery/direct chat routes and phone remain protected; archived backing sessions are not exposed.

Evidence: `chat/ManagerInspection.tsx`, `Transcript.tsx`, `AssistantStatus.tsx`, dedicated current-only main/preload contracts and runtime tests. [UX](ux/manager-telegram.md#desktop-manager-inspection---2026-10-19), [verification](../specs/011-manager-telegram/verification.md#desktop-manager-session-inspection---2026-10-19). All 1,079 tests/80 files, typechecks, lint and Desktop/mobile builds pass. Actual renderer fixtures reviewed in both themes and two desktop sizes; worker preservation, focus/keyboard, live/replacement and paging checked. Live provider/Telegram and installed app behavior remain unverified. Local changes only, no restart/install/commit/push/release. Feature-list inclusion awaits Alex's response.

### Telegram message formatting and Manager panel - 2026-10-19 (working tree)

Alex asked for a better Manager panel and for Telegram messages that look right and use Telegram's own features. Everything GeckIt sends is now rendered to Telegram HTML by a dedicated module: bold, italic, strikethrough, inline code, fenced code with language, links, quotes folded past ten lines, bullets and checkboxes, and markdown tables padded into monospace blocks. A refused formatted send is repeated once as the plain words, so no message is lost to a parse error. Answered questions keep their words and lose their buttons, acknowledgements reply to what they acknowledge, the bot fills Telegram's command menu and profile line, and `/status` lists each worker with what it is doing. The Desktop Manager panel replaces its assistant/model/session list with a state dot beside the title, one facts line and a quiet session id, and centres its loading, empty and failed bodies. Its way to the settings is a gear beside the close rather than a text button next to the title.

The panel's transcript also stops showing what GeckIt wrote into the Manager session as the JSON the manager was handed: what came from Telegram, a worker's news and the result of a GeckIt command are each drawn as what they say, with the raw text one fold below.

Evidence: `main/telegram-render.ts` (new), `telegram.ts`, `telegram-text.ts`, `index.ts` status wiring, `chat/ManagerInspection.tsx`, `chat/manager-label.ts`, `chat/manager-said.ts` (new), `chat/ManagerSaid.tsx` (new), `chat/Transcript.tsx`, `styles.css`. [UX amendment](ux/manager-telegram.md#telegram-messages-and-the-manager-panel---2026-10-19), [verification](../specs/011-manager-telegram/verification.md#telegram-messages-and-the-manager-panel---2026-10-19). All 1,097 tests/81 files, typecheck, lint and the Desktop build pass; sixteen of those tests are new. Rendering is established by the module's own output and by the fake Bot API, and the panel by the actual renderer in both themes and at a forced narrow width. No message was sent to a real Telegram bot or account, so Telegram's own rendering of this HTML is not observed. Local changes only, no restart, install, commit, push or release. Feature-list inclusion awaits Alex's response.

### Telegram reply context - 2026-10-20 (working tree)

Alex explicitly requested contextual replies. The paired bot remembers successful Manager prose chunks and known-origin acknowledgements with their original Manager session, message identity/text and causal managed-worker candidates. Replies to earlier messages retain that context across protected-state reload, while the current Manager coordinates; no manual session is attached or directly controlled. Mixed worker events retain all candidates. Unknown/ambiguous/cross-chat/foreign-author/external/quote-only references fail safely, custom quote text never supplies identity, delayed instructions retain confirmation, and native decisions retain their bound answer flow. Status/setup/error messages without reliable origin remain unmapped. Telegram message deletion is not detected; inaccessible references fall back and unowned/deleted task origins are rejected.

Evidence: `main/manager.ts`, `telegram.ts`, `telegram-bot.ts`, `index.ts`, `shared/manager.ts`, tests `manager.test.ts` and `telegram.test.ts`, [UX amendment](ux/manager-telegram.md#telegram-reply-context---2026-10-20), [focused verification](../specs/011-manager-telegram/telegram-replies-verification.md). Final full suite: 1,104 tests/81 files passed; typecheck, source/test lint and Electron production build passed. Actual ingestion through real Manager/Sessions uses fake Bot API/provider drivers and real temporary disk reload of Manager and sealed Telegram adapters; NotesStore/Sessions remain in memory. No live Telegram/provider/credential-store/installed-app restart or released availability is claimed. Narrow feature-list entry is authorized by this explicit request; older pending Manager inventory is unchanged.

### Telegram attachments - 2026-10-20 (working tree, In review)

Alex explicitly requested two-way images/files. Paired private photo and document messages now preserve captions, message/group identity and authorized reply context. PNG/JPEG/GIF/WebP bytes use existing native provider image input; other documents are real local files for supported provider tools, with a bounded UTF-8 excerpt where applicable. Manager can deliberately import retained input to an owned local worker and select an intended project deliverable for photo/document upload. Successful upload saves a Telegram message ID and Manager/worker origin. Unowned/manual/SSH/private-path transfers are rejected; media cannot answer native approvals. Files and transcript links do not trigger automatic upload.

Cache payload is bounded to 20 MiB per input, 200 MiB and 256 files, with 24h unpinned retention, queued-reference pins, startup/access/periodic cleanup and disconnect clearing. Explicit worker imports are permanent project inputs until user/project cleanup, separately documented and acknowledged. Definite upload rejection and uncertain outcomes are surfaced without blind retry. No release availability is claimed.

Evidence: `main/telegram-attachments.ts`, `telegram-bot.ts`, `telegram.ts`, `manager.ts`, `manager-operations.ts`, `sessions/index.ts`, Manager instructions, authenticated CLI command validation and tests. [UX](../specs/014-telegram-attachments/ux.md), [contracts](../specs/014-telegram-attachments/contracts/commands.md), [verification and logs](../specs/014-telegram-attachments/verification.md). Full controlled suite: 1,118 tests/82 files; typecheck, lint and Electron production build passed. The composed test uses actual Manager/Sessions, filesystem, parser/cache, authenticated operation and multipart bridge with fake Telegram fetch and provider driver. Live Telegram/provider accounts, credential storage and installed-build loading remain unverified; no live send or app restart. At initial review there was no commit, push, merge or deploy; Alex subsequently authorized pushing to main. Sharing PR #27 and formatting branch are preserved; transport integration requirements are recorded. The explicit request authorizes expanding the existing feature-list entry.

## Local links from Telegram - 2026-10-20

Open what Manager names: `main/shares.ts` (what may be shared, 12 h links, at most 20, refused paths, folder traversal and symlink checks, origin-pinned site fetch), `shared/share.ts`, `main/telegram.ts` (Open, Stop sharing, `/links`), `renderer/src/peer/main.ts` (share rooms over the phone pairing transport), `viewer/` (the link page, built into `signal/public`), `chat/ManagerTelegram.tsx` (Shared links in Settings). Tests: `test/shares.test.ts`, `test/telegram-links.test.ts`, `test/peer.test.ts`. A local harness ran the real `Shares`, peer page and viewer over Firestore and WebRTC in Chrome on this machine: site with assets, API, form redirect and navigation; folder, HTML and download files; refused traversal and hidden files; Stop, reconnect, no answer, a site whose server stopped and came back, and a press on a port nothing answers on. Not verified: another network or a real phone, the Telegram in-app browser, the Electron app. [UX](ux/telegram-local-links.md)

The link page is deployed at `geckit-signal.web.app` from `signal/public`; the hosted bundle and service worker match the build of this branch byte for byte, and only the viewer is served there (the Firestore rules and the functions are not).

Amendment, same day: Alex asked for the link to be in the words rather than behind a button, with no setting and no way to turn it off. GeckIt now reads its own outgoing message, shares what passes the checks and puts the link in place of the words (`shared/share.ts` `shareMentions`, `main/telegram.ts` `linked`); the Open and Stop sharing buttons, the `share` callback and the refusal when twenty links are live are gone, and the twenty-first link ends the oldest (`main/shares.ts`). A path written as code is linked with its backticks dropped, a path inside a fenced block is left alone, and at most eight targets in one message become links. What cannot be shared stays plain text and says nothing. Evidence: `test/shares.test.ts`, `test/telegram-links.test.ts` (five tests over the fake Bot API, including the code span, the fenced block and the eviction); the messages the real `ManagerTelegram` and `Shares` produced were rendered in a Telegram-like mock at phone width in both themes. Telegram's own rendering is still unobserved: no message was sent to a real bot or account.

## Session grants no longer flicker a conversation into asking - 2026-10-21

Alex reported that allowing a session in the Ollama library let later requests through by themselves, but the board flickered to "asking you" and back each time. The cause was in the core, not the library: an ask covered by a session grant was answered on the spot, but only after the card had been drawn and the row had been put into the asking state. The card was folded a moment later, so the request was allowed and the row still said it was asking for a moment.

An ask a session grant covers is now answered without a card at all. The public IP check still runs before the answer, and a refused check still holds it for a deliberate Try again, now under its own held operation so the retry redelivers the same answer.

Evidence: `client/src/main/sessions/index.ts` (`#asked`, `#allowed`, the `allowed` held operation and its retry), `client/test/sessions.test.ts` (two tests: the command shape and the tool shape a library sends, both asserting the row never says it is asking). Before the change the same scenario reported the states `asks` then `working`; after it, only `working`. The real core, the real OpenCode library, a real OpenCode 2 server and a real Ollama model were run together: the permission card appeared, "Allow for session" folded it, and the repeated command produced no second card and no asking state. Full suite: 1,145 tests/84 files; typecheck and lint passed. No installed-app or released availability is claimed.

## Auto mode for the OpenCode + Ollama library - 2026-10-21

Alex asked whether Auto could be simulated in the library, which had run as Manual and said so. It now runs as Auto: the tools that only look - reading a file, searching, listing and asking the person a question - go through without a card, and everything that changes something - running a command, changing a file, opening a page - is still asked about, one card at a time. There is no safety reviewer behind it, so nothing that changes anything is let through on its own. Choosing Auto while a card is up sends that card back to be asked about again under the same rule.

The rules are OpenCode's own, and its own order matters: it takes the last rule that matches, so the wildcard that asks comes first and the tools that may run on their own come after it. This was confirmed against a live OpenCode 2.0.25 server, which also confirmed the tool names it asks with (`read`, `glob`, `grep`, `list`, `shell`, `edit`).

Evidence: `examples/opencode-provider/src/transcript.mjs` (`autoPermissions`, `autoAllows`), `src/driver.mjs` (the mode, the rules and `permit`), `test/provider.test.mjs` (Auto rules, and the switch to Auto allowing what only reads while asking about the rest), the library README and `docs/ux/opencode-llama.md`. Library suite: 49 tests. Against a live OpenCode 2 server and a real Ollama model, Auto reported mode `auto`, read a file without a card and asked about the command. The published library was updated and pushed; no installed-app or released availability is claimed.

## Automatic Manager recovery - 2026-10-21 (working tree)

Alex explicitly requested automatic recovery from "Manager unavailable". The local Manager record contained "Did not finish" with queued input and no uncertain operations; the runtime previously latched that error until manual retry. Ordinary turn/send/setup failures now schedule one retry after 5 seconds, doubling to a 60-second cap until a turn completes. Recovery retains the selected backing assistant/model and session, reconciles current work, then continues queued input in order. Begun inputs and CLI effects are not replayed. Pauses, disabled assistants, native approvals/refusals, non-transient VPN/hook guards, missing role metadata, provider mismatches and uncertain operations remain protected; manual-recovery refusals persist across restart. Lifecycle changes invalidate pending recovery work.

Evidence: `client/src/main/manager.ts`, `client/test/manager.test.ts`, [UX amendment](ux/manager-telegram.md#automatic-manager-recovery---2026-10-21), [verification](../specs/011-manager-telegram/manager-recovery-verification.md). All 1,166 tests, typecheck, package lint, production build and diff check pass. Focused tests exercise the real Manager/Sessions with injected provider drivers, actual temporary disk reload and timer control, including ordering, identity, worker preservation, backoff/reset, reload, interrupted sends, late results, cancellation, guard/native refusals and delayed creation races. The existing real CLI socket test also passes. No renderer layout or control wording changes; live inference, Telegram and installed-app loading are not established by these fixtures. Feature-list expansion is authorized by the explicit request; no release availability is claimed.

### Manager VPN lookup correction - 2026-10-21

Alex reproduced the unavailable state with the exact public-IP lookup failure. Read-only inspection of the local durable records confirmed an enabled, unpaused Manager with `manualRecovery: true`, a retained message and `VPN_IP_UNAVAILABLE_ERROR`. The initial recovery excluded all guard failures; manual Manager retry could also queue reconciliation behind the retained send. Manager now automatically revalidates this exact transient failure, including old manual-only records. Sessions retries the authorized retained Manager message through its existing IP checks, or sends reconciliation for an already-started turn interrupted by the monitor. Verified unapproved IPs, invalid configuration, native answers and hook blocks remain held. Ordinary worker recovery is unchanged.

Evidence: `client/src/main/manager.ts`, `client/src/main/sessions/index.ts`, `client/test/manager.test.ts`, [UX correction](ux/manager-telegram.md#vpn-lookup-recovery-correction---2026-10-21) and [verification](../specs/011-manager-telegram/manager-recovery-verification.md). Runtime tests use real Manager/Sessions with substituted IP checks and provider drivers. They cover repeated lookup failure, approved recovery and FIFO delivery, old saved holds, manual retry, mismatch, native approval answers, monitor interruption without prompt replay and cancellation during a pending check. Live inference, actual VPN/network recovery and installed-app loading are not established by these fixtures. No renderer layout or wording changed. Full suite: 1,177 tests; typecheck, actual package lint, production build and diff checks pass.

### Manager CLI delivery recovery correction - 2026-10-21 (working tree)

Alex explicitly requested unattended recovery from the screenshot's paused state. Read-only inspection found enabled Manager, the retained Codex identity, 16 queued requests and one uncertain `telegram send-file` rejected by the bridge's earlier connection-wide uncertainty flag. Manager now recovers coordination without replaying that action. Old automatic delivery pauses migrate automatically; explicit user pauses are separately persisted. Interrupted reads become failed reads with no review decision. Authenticated host results are saved before the CLI reply, so a lost reply uses its receipt and late completion resolves uncertainty without another mutation. Unresolved operations stay available to reconciliation and do not block other work. Telegram retains individual upload fingerprints before sending and after an uncertain outcome, including across restart. Uncertain text messages and other files no longer block all uploads.

Evidence: `client/src/main/manager.ts`, `client/src/main/manager-operations.ts`, `client/src/main/manager-protocol.ts`, `client/src/main/telegram.ts`, `client/test/manager.test.ts`, `client/test/telegram.test.ts`, [UX correction](ux/manager-telegram.md#cli-delivery-recovery-correction---2026-10-21) and [verification](../specs/011-manager-telegram/manager-recovery-verification.md). Final validation: all 1,206 tests in 85 files, all TypeScript targets, package lint, production build, Mermaid and diff checks passed. The new composed recovery and fresh-upload regressions fail on the pre-fix source for the reported reasons. One unchanged settings-file watcher timed out on a full run, then passed in isolation and on the final full rerun. Providers and Telegram network remain substituted; no live inference, real Telegram send or running-app reload is claimed. This expands the recovery feature Alex explicitly requested. Availability remains working-tree only; active app and conversations are not restarted.


## Worker retry and immediate Manager steering - 2026-10-24 (working tree)

Alex explicitly requested Sol implementation of truthful worker delivery results, deliberate CLI recovery after VPN pauses and immediate corrections into current work. Ordinary Send keeps its follow-up queue. Explicit `sessions retry` shares the app recovery path and VPN/native checks. Explicit `sessions steer` uses the working driver's native injection, refuses unsupported or blocked states without silently queueing, and leaves other queued work in place. A host-accepted dispatch does not prove native transport acceptance or model application; a steered receipt means native injection resolved, not that the model consumed it. Persisted attempt metadata and immutable command receipts allow current state to be distinguished from earlier notifications/results.

Evidence: `client/src/main/sessions/index.ts`, `manager-operations.ts`, `manager-protocol.ts`, `manager.ts`, [UX](ux/manager-retry-steering.md), [incident and verification](../specs/011-manager-telegram/retry-steering-verification.md). This expands existing orchestration/recovery entries under Alex's explicit request. Availability remains working-tree only; live app and worker sessions are not restarted.

### Manager VPN address-change recovery - 2026-10-24 (working tree)

Read-only persisted Manager state matched Alex's screenshot: enabled, not user-paused, retained exact unapproved-address error, manual recovery, and a held message. Both Manager recovery eligibility and Sessions.retryManager recognized unavailable lookup errors only. Automatic revalidation now includes exact canonical public-IP mismatch errors through the existing guarded retry path, without dispatch while verification fails. Configuration/hooks/native answers remain outside automatic recovery. See [UX decision](ux/manager-retry-steering.md#manager-recovery-after-a-changed-vpn-address) and [verification evidence](../specs/011-manager-telegram/retry-steering-verification.md). This extends the approved recovery workflow rather than adding another product feature.

## Manager task sources - 2026-10-25 (working tree)

Explicitly requested by Alex: external sources, working hours and first Voice Memos confirmation flow. The new feature entry describes only this working-tree slice, not released support. Shared typed source/cursor/read/capability contract, atomic intake state, baseline/cutoff, schedule and durable confirmed handoff live in `shared/manager-intake.ts` and `main/manager-intake.ts`; `main/voice-memos.ts` queries a temporary copy of observed private macOS storage and converts copied audio. Only enabled builtin restricted classifiers can analyze transcripts, behind the existing VPN check. Existing paired Telegram decisions authorize task/note/ignore; actual Manager delegation and native permissions remain. Settings uses existing components/tokens.

Evidence: `test/manager-intake.test.ts`, `test/voice-memos.test.ts`, `test/intake-classify.test.ts`, source additions in `test/manager.test.ts` and `test/telegram.test.ts`; actual Settings renderer fixture `test/browser/manager-sources/`. Native SQLite and afconvert exercise synthetic recordings only. The local real Voice Memos read-only probe was denied; no private recording, real classifier call or live Telegram was exercised. Full verification results are recorded in [the feature quickstart](../specs/015-manager-sources/quickstart.md). Linear remains an extension contract, not an integration.

Manager source connection follow-up: automatic current-user Voice Memos discovery, compact source-first Settings, permission-pane action and local transcription readiness. Legacy source IDs/paths and intake state remain supported. Actual-library read is access-blocked on this host; connection and migration regressions use isolated fixtures.

## Desktop gecko - 2026-10-28 (feat/gecko-character branch)

Alex approved the entry on 2026-10-28 after asking for the demo gecko to be built into the app with resize, move and hide/show. The floating window and its menu window are `client/src/main/windows.ts`; state, cursor, menu choices, screenshot, voice task and tray item are `client/src/main/gecko.ts` and `client/src/main/tray.ts`; the state rules and menu layout are `client/src/shared/gecko.ts`; the drawing from the demo's frames is `client/src/renderer/src/gecko/`. Behaviour and wording: [UX](../specs/016-gecko-character/ux.md).

Evidence: commits ba1e6c8 and 2ebd3cc; lint, typecheck and 1378 tests pass (`client/test/gecko*.test.ts`). Checked in the preview page and an Electron harness with the gecko's own window options (`docs/design/gecko/frames-electron.jpg`, `menu-electron.jpg`). Not exercised: real speech through to New task, the crosshair after the camera, a file dragged from Finder, the real menu bar item, and other systems. Not merged or released.

## 2026-11-01: Manager CLI preferences and explicit worker models

Alex explicitly requested reading and changing Manager user instructions and existing employee names through the official authenticated CLI, preserving other data, plus explicit validated model selection for new workers. Working-tree implementation only; not deployed to the running host.

Evidence: `main/manager-operations.ts` advertises and validates `settings manager`, `settings manager-edit`, `employees rename` and `sessions start --model`. Preference writes require the existing host-bound confirmation. `Manager.#editInstructions` patches only durable config.instructions with an exact expected-value check; unchanged Manager rules are composed into the next dispatch context. `Employees.rename` checks the expected name inside the serialized catalog writer and preserves the latest other fields. New-worker models are checked against the selected provider and the host rechecks authority after lookup. No running-worker model mutation was added.

`test/manager.test.ts` covers authenticated socket dispatch, forged credentials/inactive operations, expected-value conflicts, unsupported/repeated fields, missing IDs, concurrent role edits, durable reload/readback, empty instructions, guide-sync failure, captured next-turn provider context, model rejection/selection and revoked authority. The provider is a test driver, not live model recall. `docs/manager-cli-preferences.md` provides literal Manager command objects and readback steps for the agreed values, which have not been applied. The live pre-change official read returned empty Manager instructions; the current session UI reported gpt-6.1-sol, High. See the delivery verification record for check results and dependency status.

## 2026-11-02: Built-in Manager task continuity

Alex explicitly requested that this rule ship in GeckIt for all users rather than exist only in his saved Manager preferences. `MANAGER_INSTRUCTIONS` in `client/src/main/manager-protocol.ts` now requires reading the candidate worker's latest user request and recent responses before reuse. Only the same task's clarification, correction or next step continues that conversation; independent tasks or unclear relationships start a new conversation. Project, employee, topic or keyword overlap alone is insufficient. Employee identity and source memory continue across distinct task conversations. Explicit user selection of a conversation takes precedence. Ordinary Send guidance is narrowed to a later step of the same task.

Evidence: `client/test/manager.test.ts` exercises the actual Manager context dispatch path with empty saved instructions, checking the built-in policy at initial dispatch, CLI continuation, later user request, reload reconciliation and the restored user request. All 135 Manager tests and all four TypeScript configurations pass. The initial sandbox run denied three existing test Unix sockets with `EPERM`; the complete Manager file passes with local socket access. The provider is substituted: this proves instruction delivery, not live model compliance or host-enforced semantic classification. [UX](ux/manager-telegram.md#worker-task-identity---2026-11-02). No renderer layout, control or theme changes; no live Manager/worker restart, release or publication. Working-tree support only.


## 2026-11-02: Shortcut employee in each row

Alex explicitly requested visible assignment in the Shortcuts list and direct delivery to main. Desktop `client/src/renderer/src/chat/ShortcutList.tsx` and phone `PhoneShortcuts.tsx` reuse `EmployeeBadge` in each assigned row, including its portrait, full-name title and archived state. Unassigned rows add no label; unresolved IDs show "Employee unavailable". A mixed fallback desktop group says "Other shortcuts". Phone archived Run is disabled, matching the existing host restriction, and its timetable says "Paused while archived". Existing assignment editors and employee groups remain. [UX](ux/employees-team.md#13-сотрудник-в-каждой-строке-shortcuts---2026-11-02).

Observed in Safari using actual renderer components and app styles from `client/test/browser/shortcut-employees/`: light/dark desktop and 390px phone viewport, assigned/unassigned/archived/unavailable and long-name rows, list scrolling, desktop search/focus, desktop save and reopen, cancellation preserving assignment, and phone assignment removal updating the row after Save. Visible mock-native evidence showed one save and zero runs for each saved flow. Full client typecheck, fixture typecheck, direct ESLint over src/test and desktop/mobile production builds passed (existing mobile chunk-size warning). Performance review: existing memoized badge and stable catalog objects; phone builds one memoized employee-ID map, desktop reuses its resolved group employee; no per-row employee scan, new timer or animation.

Native shortcut APIs and model discovery were substituted. These checks prove rendering and save-request handling, not real account persistence, a paired iPhone, actual scheduling or task execution. Read-only live CLI inspection found all seven current shortcuts unassigned; none was changed. The active app was not restarted. Desktop Cmd+Enter did not trigger the fixture save with document focus in native Safari; Save button passed. This change does not alter that existing keyboard handler. Working-tree support, pending Development build after push; no Stable promotion.

## CRON start-window CLI - 2026-11-02 (working tree)

Alex requested CLI support before configuring Kate's automatic schedules. `main/employees.ts` accepts `--start-window-minutes <N|none>` on add/edit, validates through the shared scheduler before confirmation, includes the window in approval and plain-text listings, preserves it across unrelated changes and removes it with manual scheduling. `cli/index.ts` documents the option. `test/employees-team.test.ts` covers limits, add/edit/readback, unrelated edits, clearing, manual mode and declined changes. The existing real socket CLI and scheduler tests pass (50 targeted tests total), as do TypeScript and targeted ESLint. No renderer changes. Running GeckIt still uses the old main process: the harmless invalid-value probe reports unknown option. Runtime configuration requires the new backend to load without interrupting active conversations; real application window readback remains pending.

Live application verification later on 2026-11-02: the running GeckIt Local accepted the new flag. Six existing Kate shortcuts were edited through the official CLI, with the application's normal conversation confirmations, to CRON schedules, mode=auto and startWindowMinutes=120. Each save was followed by readback; a separate final employees-shortcuts read confirmed all six on=true with expected CRON/window and next timestamps. Evidence is /Users/alex/Projects/mine/my-workspace/pet-projects/smm/shortcuts/schedule-log.jsonl and verified-schedules.json. No new duplicate shortcuts or direct settings writes. This session did not restart the application. Future timetable execution has not yet been observed.


## Manager shortcuts replace Voice Memos intake - 2026-11-02 (working tree)

Explicit user request: remove Voice Memos from Manager and allow Manager as a manual/cron shortcut target. [UX](ux/manager-shortcuts.md). `shared/api.ts` adds the explicit target and host capability; `shared/shortcut-save.ts` checks capability and readback; `main/store.ts` retains target across settings reload. `main/shortcuts.ts` routes manual/timed Manager requests through `Manager.runShortcut` in `main/manager.ts`, using the durable Manager inbox and protected Manager session rather than starting or renaming a worker. Pending/in-flight admission is deduplicated; changing target clears stale prior-session links. Desktop/phone editors, Team, menu bar and employee CLI expose the target and group Manager separately.

The Manager integration no longer constructs or polls legacy intake, rejects re-enabling it through old clients, ignores stale intake decisions and retires queued automatic handoffs. It retains source configuration (disabled), `manager-intake.json`, notes and recording files. If history exists, Manager shortcut context points to baseline and handled IDs as untrusted historical evidence to consult when coordinating recording work; no automatic replay or claimed model guarantee. No live shortcut or timetable was created and no active conversation restarted.

Verification: full suite passed 103 files / 1,481 tests, including persistence, scheduler, actual Manager/operations, CLI, UI-removal and legacy read-only adapter tests; client and fixture typechecks, lint, desktop and mobile builds pass. Actual desktop/390px phone shortcut editors and Team > Manager were inspected and exercised in light/dark Safari fixtures, including paused timetable persistence, invalid cron, save failure and Manager create entry. Provider/native boundaries are controlled fixtures, not live recording analysis or task creation. Complete keyboard traversal/submit and a paired physical phone remain unverified. Detailed rendered evidence and performance review are recorded in the UX verification section.


## Headless service - 2026-11-03

Requested by Alex: "geckit должен поддерживать headless режим" and "Сделай это, выдели". Implemented in the working tree, not released.

- Shared execution bootstrap: `client/src/core/sessions.ts`, `hosts.ts`, `platform.ts`; desktop uses the same session/provider and host factories through its Electron adapter. Existing execution, queueing, Manager, employees and scheduler classes are reused.
- Standalone Node entry and service lifecycle: `client/src/service/index.ts`, `core/runtime.ts`, `ownership.ts`, `socket.ts`. One owner per data directory; private operator credential and Unix endpoint; clean shutdown drains accepted commands and disposes runtime resources. Stale crash ownership requires deliberate inspection and cleanup.
- Operator commands: `client/src/cli/service.ts`, `core/operator.ts`, `shared/service.ts`. Separate local operator path; ordinary assistant task/team requests still wait for explicit answers. Native replies are bound to pending cards and report whether the host accepted them. OS-account access remains trusted, not a multiuser sandbox.
- Packaging: `client/service.vite.config.ts` emits a copied standalone bundle without Electron or runtime npm installation. Provider CLIs and their account setup remain external.
- Evidence and limits: [verification record](../specs/019-headless-service/verification.md), [operating guide](headless-service.md), real Node service/CLI subprocess tests in `client/test/headless-service.test.ts` with a child-process fixture provider. Real model accounts, a Linux VM/systemd installation, live SSH and an external GUI client were not verified. No active GeckIt process was restarted or deployed.


### Full desktop/CLI extraction - latest authorization

Alex expanded scope: "Полностью реализуй это выделение, чтобы CLI и desktop работал, и все остальное тоже". Desktop now uses `main/service-client.ts` and the private `core/rpc.ts` endpoint. `core/runtime.ts`, `core/application.ts` and `service/application.ts` own application state, commands, events, secret migration and native request routing. Desktop starts or attaches to one detached owner, keeps native adapters, and closing it leaves accepted work running. Generic operator methods/call extend the existing CLI; phone retains its restricted bridge. Ordinary dev/build/package includes service assets. Update installation coordinates idle service shutdown.

Evidence: built Electron + independent service + CLI acceptance passed with a fixture provider, including bidirectional state/events, desktop exit during execution and attachment to the same service PID. Real renderer task/permission/theme flows and light/dark layouts were inspected against that service. Full suite passed 1515 tests; detailed checks and honest platform/account limits are in [verification](../specs/019-headless-service/verification.md). Node vault crypto/filesystem and migration tests passed with fake OS-store runners. Existing native and external integrations are preserved in code and regression tests; real provider accounts, OS key stores and third-party connections were not verified here. No commit, push, deployment or active app restart.


### Manager chat in the app - 2026-11-05 (working tree)

Alex requested Manager chat inside GeckIt and authorized the documented desktop and paired-phone implementation with "Реализуй". Desktop opens it from the status bar or Team; phone opens it from Tasks or Team and returns to the previous page. First setup has three required steps; Telegram is a separate optional channel. Text uses the existing Manager session, inbox and workers, with queued host-accepted requests, history and current decisions. Supported native answers keep the existing host permission and VPN checks; ordinary backing-session mutation remains prohibited. Persistent per-device drafts, stable request IDs and durable host receipts retain work and reconcile uncertain replies before retrying. Host acceptance does not promise that the model read or completed the request.

Evidence: shared/manager.ts, main/manager.ts, manager-approvals.ts, core/IPC/preload/phone wiring, chat/ManagerChat.tsx, ManagerComposer.tsx, ManagerInspection.tsx, Transcript.tsx, Manager setup and Team/phone routes. [Approved UX](ux/manager-chat.md), [design handoff](../specs/021-manager-chat/design.md), [verification and limits](../specs/021-manager-chat/verification.md). Runtime tests use real temporary persistence and injected provider/Telegram boundaries; renderer checks mount the actual components with explicitly synthetic native services. Live provider, Telegram account, native credential store, WebRTC peer and physical phone integration were not exercised. Initial review covered source changes without app restart or installation. Alex subsequently requested a direct push to main; the isolated pre-push check passed 1,540 tests, typecheck, lint and desktop/mobile builds. See the verification report for delivery context and remaining integration limits. The feature-list entry follows Alex's explicit request for this feature.

Alex's follow-up requested a chat recheck and a Manager icon at the top. `Board.tsx` now opens the same chat from the configured Manager portrait beside Team; `ManagerInspection.tsx` repeats that portrait in the header. The recheck also fixes separate question scrolling and answers locked after native refusal, and detects an old service before app-chat writes. The running service's read-only method handshake confirmed that it lacks `manager:sendApp` and `manager:answerApp`; it was not restarted. The follow-up remains local source work. See the appended verification results for 1,605 passing tests and actual-renderer checks with synthetic service boundaries.


### One sectioned configuration file - 2026-11-05 (working tree)

Alex requested: "ok, then merge into one. Like it's in vscode, with sections". Reusable configuration lives in versioned settings.json: preference groups, hosts, shortcuts, phrases, employees and Manager configuration. Types derive from Settings, Employee and ManagerConfig. Settings, Employees and Manager use one synchronous read-before-write boundary; Manager queue updates do not rewrite configuration. Legacy originals are preserved in private backups/configuration-v1 files. Device identity, pairing, transcription history, favorites/order and shortcut execution history use local-state.json; session metadata, Manager runtime and existing vault stores remain separate.

Evidence: client/src/shared/configuration.ts, client/src/core/configuration.ts, main/store.ts, employees.ts, manager.ts, local-data.ts, session-migration.ts and cli/index.ts. [Configuration and transfer](configuration.md), [specification](../specs/022-unified-configuration/spec.md), [verification](../specs/022-unified-configuration/verification.md). Tests use actual temporary files and injected provider boundaries: migration, exact backups, restart, copying one file, destination identity, shortcut history, section interleaving, malformed files and forced write failures. No active installation migration, app restart, credential-account transfer or real external-provider verification is claimed. Desktop General Settings now includes Open configuration, Export and Import controls; the follow-up verification record distinguishes renderer fixtures, real service/filesystem checks and unavailable native checks. Not released.


## Agent settings and shortcuts without additional confirmation (2026-11-05)

Requested explicitly by Alex in Codex session `01a1ace8-8e2b-7dd3-aa4e-724fb333b230`. Product behavior and boundaries: [UX](ux/agent-settings-shortcuts.md).

- Worker `settings schema/show/edit`: `shared/agent-settings.ts`, `cli/settings.ts`, `core/operator.ts`, `main/agent-settings.ts`. Manager advertises the same schema and executes the same settings handler in `main/manager-operations.ts`.
- `main/employees.ts` skips the extra team request only for shortcut and Manager-preference commands; compact Manager access admits saved-shortcut reads/writes while other catalog writes retain their previous boundary. Manager instructions retain expected-value conflict checks. Other Manager decisions and native permissions retain their previous behavior.
- `test/agent-settings.test.ts` checks schema, atomic invalid values, provider boundaries, maps/arrays, expected-value conflicts and related preferences. `test/employees-team.test.ts` checks shortcut lifecycle with no ask and unchanged catalog approvals.
- `test/headless-service.test.ts` runs the built service and CLI on temporary data with a fixture provider, verifies worker writes/readback/restart, disk state, actual dispatch of changed prompts, and Manager commands via its authenticated subprocess CLI under approve delegation without decisions. `test/manager.test.ts` additionally checks auth, preference conflicts, durable instructions and absence of decisions.
- Installed GeckIt/Manager was not restarted or updated. Fixture provider completion proves host dispatch and persistence, not live provider integration. Renderer and phone interaction review is blocked by browser access; no renderer/CSS changes were made.


## Task status technical history - 2026-11-06, local working tree

Alex requested status updates including Done without an extra product card, with deterministic technical attribution from the authenticated host. Existing move history now retains previous/new status, time, factual executor and known transport/operation references; legacy stays unknown. CLI, Manager and Chat share formatting. Old pending decisions are preserved without automatic consent; native and unrelated confirmations remain.

Evidence: [UX](ux/task-status-history.md), [verification and limits](reports/task-status-history.md), `shared/api.ts`, `shared/status-history.ts`, `main/manager.ts`, `main/manager-operations.ts`, `main/sessions/index.ts`, `main/store.ts`, core fixed desktop/phone routes, and Chat `StatusHistory`. Full local suite passed; installed application and live accounts were not restarted or published. Canonical feature-list wording proposed separately; no unapproved list addition.


## Telegram table integration - 2026-11-06

Integrated the ready wide-table behavior from `32604e1a8450f9bbdece1ad3c9630f56facdf075` while retaining the current terminal approval diagnostics, safe local-link rendering, Manager thread routing, history actions and worker-deletion instructions. Plain tables fit a 36-character monospace grid; wide or formatted tables become labeled row entries, preserving escaped and code-span pipes. Manager's phone guidance applies specifically when answering in Telegram. The older combined feature-list draft in `4b8c2e7f` was not copied over the current approved feature list or newer local-link behavior.

Evidence: `test/telegram-render.test.ts` covers narrow/wide tables, weekly plans, numbered rows, matching separator counts, code/escaped pipes, long-table row splits, and one mixed answer containing a wide table, a local guide link, terminal approval diagnostics and fenced code. `test/telegram.test.ts` checks actual notify payloads and formatting rejection through a fake Bot API. These checks establish generated Telegram HTML and plain fallback; Telegram client rendering and live account delivery remain unverified. [UX amendment](ux/manager-telegram.md#tables-that-fit-a-phone---2026-10-20).

Integration checks: 69 focused Telegram tests passed; full serial suite 1,735 passed and 2 skipped across 126 passed files and 2 skipped files. Typecheck, lint, desktop/service build and mobile build passed. The first default-sandbox full run was stopped after local IPC/SSH fixture denials; the successful full run allowed those isolated fixtures. No live Telegram messages or user-data mutations were made.

### Unified local and registered-host CLI configuration - 2026-11-07 (working tree)

Alex explicitly requested this implementation. The existing Agent settings and shortcuts entry now includes ordinary CLI target selection, dedicated entity commands and guarded provider disable. Full method/field coverage, evidence and limits: [CLI audit](feature-audit-cli.md). No real providers, credentials, grants or remote computers were changed during verification. Not released.


### Native team Telegram topic (working tree, unreleased)
Specification and workflow: `specs/028-team-telegram/`. Owner setup in `client/src/renderer/src/chat/ManagerTelegram.tsx`; native parser/controller in `client/src/main/telegram-bot.ts`, `telegram.ts`, `telegram-team.ts`; provenance, inbox and operation isolation in Manager/runtime; native attachment scopes and pins reused. Tests in `client/test/telegram.test.ts` and `manager.test.ts` inject Telegram fetch and a free in-memory provider. Browser fixture uses actual component/styles. Covers same-bot replacement, durable handoff, queue reconstruction with six requests and exact image bytes, scope refusal before downloads, callbacks and async revocation, queue capacity and private compatibility. Transition/rollback in `docs/ux/team-telegram-transition.md`. Standard checks remain constrained by reproduced baseline/dependency failures; see the external task validation report. No installed app changes or live Telegram acceptance.

## GeckIt result label - 2026-11-18 (working tree, not released)

Alex approved the label revision with "Implement it" in GeckIt session codex:01a1eda0-4164-70a3-a4cd-5fb6612ee20a. `client/src/renderer/src/chat/ShortcutDestinations.tsx:28` now names the local result choice "GeckIt" across desktop and phone. Existing local task/board routing remains unchanged. Actual-component light/dark browser checks cover selection, clearing external routing, save/reopen and cancellation; native boundaries are fixtures. Existing shortcut/save/persistence tests passed. Build and full-suite limits are recorded in [the implementation plan](plans/cron-geckit-destination.md). No live schedule, physical-device or external-channel result is claimed.

## A paired computer in its own window - 2026-12-23 (on main, not released)

Alex approved the addition to "Sidebar navigation and computer switching" on 2026-12-23. Commit `a1f97256`; design in [docs/ux/remote-clients.md](ux/remote-clients.md), "A computer in its own window". `showComputerWindow` in `client/src/main/windows.ts` keeps one window per computer, `computer:show` in `client/src/main/index.ts` answers the menu, the icon is `aside` in `client/src/renderer/src/remote/Computer.tsx`, and `DragRegions.tsx` repeats the framed workspace's drag areas on the window's own page. Tests: `client/test/computer-windows.test.ts`, `client/test/drag-parts.test.ts`. An isolated macOS Electron harness paired with a real fixture service over WebRTC covered opening, bringing forward, moving a computer out of Chat, the menu by mouse and keyboard, and native presses on the bar with and without the drag areas. Not exercised: a drag across the screen, switching one window between two real computers, Windows and Linux. The windows do not reopen at the next start or remember their place.

## People and accounts - 2026-12-23

Alex approved the entry on 2026-12-23 ("add"). Accounts are commit `ec47491b`, first tagged v1.429.0; design in [docs/ux/accounts.md](ux/accounts.md). The computer that takes a message names its sender (`signed` in `client/src/core/application.ts`, `client/src/shared/said-by.ts`), and `Turn` in `client/src/renderer/src/chat/Transcript.tsx` draws `PersonFace` and the name, on the person's own messages too since Alex looked for it there. The actual Transcript was checked with fixture messages in light and dark on desktop and in the phone layout; `client/test/sign-in.test.ts` covers names read back from the assistant's file. Two real devices in one chat remain unverified. Manager messages carry no person.
