# Rate answers and measure them

- Request: "mark AI responses with 👍 ... save which skills are used, AI version, user id and client id, what else metadata", then "Yes, also in UI it should be clear that I measure, also there should be skill for AI what we store". Day plan: my-workspace/tasks/2026-12-24.md, GeckIt.
- Checkout: /Users/alex/Projects/mine/geckit, main (shared with other sessions' uncommitted work). Session https://claude.ai/code/session_012rPUxTudNgzi3ggzTBYWaj.
- Started: 2026-12-25

## Acceptance conditions

- Press 👍 under a final answer -> pressed, still pressed after reopening; press again -> gone.
- Press 👎 -> reason menu; a chip saves the reason; Esc keeps 👎 without one.
- First rating on a device -> the "GeckIt measures answers" note; never again on that device.
- A final answer finishes -> one `answer` line in `<data>/ratings.jsonl` with model, versions, skills, cost and asker.
- A rating -> one `rating` line in the log and the rating on the note; a second person's rating counts separately.
- `geckit ratings` -> totals and 👍/👎 per model and skill; `--json` one joined line per answer.
- Ask the assistant what is stored -> it uses `read-answer-ratings`.
- Assumption: Manager answers can be rated too; read-only views cannot.
- Unknown: none.

## Progress

### 1. Prepare the UX document

- [x] Done
- Evidence: docs/ux/answer-ratings.md, specs/047-answer-ratings/spec.md

### 2. Prepare the UI and test it

- [x] Done
- Evidence: client/src/renderer/ratings-preview.html (real Transcript and RateAnswer on fixtures), in the GeckIt test browser (Firefox): light 900x700 (/private/tmp/claude-501/s/732096369667/scratchpad/r1-light.png), first-rating note (r2-measured.png), 👎 menu (r3-why.png), dark (r4-dark.png), phone 390x760 (r5-phone.png), failed save (r6-failed.png). Fixed after review: the menu closes on failure, focus goes back to the thumb on Esc, failure is shown as text for touch.

### 3. Write the feature code

- [x] Done
- Evidence: shared/ratings.ts, core/ratings.ts (log, join, `geckit ratings`), Sessions (`ratings` on the note, `#answered`, `rate`, `#withRatings`), `chat:rate` in core/application.ts, runtime writes `<data>/ratings.jsonl`, desktop and phone plumbing, RateAnswer.tsx, Transcript.tsx, styles.css, Icon.tsx. `npm run typecheck` passes, eslint on changed files passes.

### 4. Update the related distributed skills

- [x] Done
- Evidence: new skills/read-answer-ratings/SKILL.md (version 1, 605 words, 43-word description). No existing skill describes answers' footers or ratings.

### 5. Update the feature list

- [x] Done
- Evidence: Alex approved 2026-12-25; entry in docs/features.md (Desktop and work management), evidence in docs/feature-audit.md.

### 6. Write unit tests

- [x] Done
- Evidence: client/test/answer-ratings.test.ts (answer record at turn end, one rating per rater, asker role, take back, log join and summary). `npm run test`: 215 files, 2624 tests passed.

### 7. Test the feature through UI tools

- [ ] Done
- Evidence: UI walked in the preview with a stubbed `chat.rate` (press, take back, switch, reason, Esc, failure). `geckit ratings` run on a scratch log. Not done: the running dev app, since its service must restart to load the new main code and Alex uses it live.

### 8. Test the final UI

- [x] Done
- Evidence: light, dark, phone width, keyboard Esc and focus. performance-review: no problems found (static). Not checked: Electron/Chromium rendering, measurement in the running app, phone rebuild.

## Result

- Delivery: pushed directly to main at Alex's request.
- Remaining blockers: live check in the dev app, which needs a restart Alex does himself (this session runs inside it).
