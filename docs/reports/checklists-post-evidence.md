# Checklists article: private evidence notes

Draft: `docs/reports/checklists-post-v1.md` (revision v1, 2026-11-23). Assistant-written original draft (Claude Code session a971072e-37c0-45f0-8636-bcc629ec9e16), Own English standard applied. Not for publication.

## Audience and angle

- Readers: people who run Claude Code or Codex for repeat work and want "done" to mean something; GeckIt's paying audience is startup CEOs who delegate work (memory: geckit-paying-audience). The article avoids code-heavy detail and uses the sales-email example from the README screenshot.
- Overlap: the public changelog (geckit.app/blog/changelog/, November 2026) has one paragraph "Give each run a checklist". No article covers checklists yet.
- Open question the vendor docs leave: how to keep order across several results and stop for a person. That is GeckIt's part.

## Market context (fetched 2026-11-23, no dates shown on either page)

- Claude Code, "Keep Claude working toward a goal", https://code.claude.com/docs/en/goal: a separate evaluator (small fast model) checks the condition after every turn; it "doesn't run commands or read files independently"; condition up to 4,000 characters; advice "One measurable end state", "A stated check", "Constraints that matter". No approval gate.
- OpenAI cookbook, "Using Goals in Codex", https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex: the working model marks a goal complete "only when the evidence supports completion"; goal "narrow enough to audit but broad enough to let Codex choose the next action"; not for one-line edits. No approval gate.

## Implementation and tests

- UX spec: `docs/ux/task-checklists.md` (approved by Alex 2026-11-16), decisions "One item at a time", "A person's item is a turn, not a goal", "Approve above the composer, and a message means not yet".
- Code: `client/src/shared/checklists.ts` (`checklistGoal`, `personTurn`, proof wording per check: command check is written into the goal as "`cmd` exits with 0"; GeckIt does not execute it). UI: `renderer/src/chat/TaskChecklist.tsx`, `ChecklistField.tsx`.
- Commits: 228bab21 (task checklists), 6d7b972a, 88570072 (Approve bar, message sends back), 654e28e1 (shortcuts keep a checklist), 1a2d29f9, afe31d17, 2f28f381 (handoff recovery), d5bfca96 (Apple-style panel), 42ac7a1f (Codex native goals), df1f998c (Start goal).
- Tests: `client/test/checklists.test.ts`, 11 tests, all passed on 2026-11-23 (vitest). Checklists also covered in shortcuts, manager, codex and sessions tests (not rerun).
- Release: Development v1.258.0 per `docs/features.md`; current Stable (Latest) release is v1.302.0, so checklists are in Stable. `docs/features.md` still says "not promoted to Stable" and "A live Claude or Codex round trip through all items remains unverified"; this article task itself runs a 4-item checklist live, which is partial evidence only.

## Discussions

- Claude session a0e10892-6bf6-4cdc-a302-0153491954d5 (2026-11-16): Alex's idea ("checklists for tasks, which are automatically enforced... like workflow"), "could be instead of goal?", the one-combined-goal first pass, Alex's question "Interesting if checklist is actually set one by one to goal?", and the switch to one item per goal. Assistant's stated risk: the goal verdict can be wrong (stale test run).
- Claude session 1a4746f3-f2a1-4a9d-81c6-a1be2f5010fb (2026-11-17): first goal met but next not started; led to handoff recovery fixes.
- Claude session cfa25560-7f44-47c1-b3f7-7dfac8840a70 (2026-11-16): goal set while typing an item; fixed so it waits.
- The "Still waiting for your approval" loop is recorded in the UX spec, section "A person's item is a turn, not a goal".

## Visuals

- Cover/illustration: `weroost-sites/geckit/landing/public/ill/approve.webp` (gecko with a clipboard, person approving on a phone), reused from geckit.app.
- Desktop: `public/shots/checklist.webp` (same as `docs/screenshots/checklist-light.png`, demo data, 2026-11-20).
- Phone: `mobile/store/4-checklist.png` (App Store screenshot, demo data).

## Open factual questions for Alex

1. "People like": no recorded user feedback on checklists was found. Add a real quote or reaction, or leave the article without one?
2. Phone: say "the iPhone app" (TestFlight Public) or name TestFlight explicitly?
3. Checker: one FLAG (parallel lists) in the two explanatory lists; kept.
