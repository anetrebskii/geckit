# Time tracker foundation

- Request: Implement the first two phases proposed in the Events Tracking handoff.
- Checkout: `/Users/alex/Projects/mine/geckit`, `main`.
- Started: 2026-12-10.

## Acceptance conditions

- Slack, Discord and Telegram messages accepted by Manager retain the sender's channel identity and native message ID. Existing libraries can omit the sender.
- Time events append to local day files without persisting message text. Open marks checkpoint separately and can recover at their last observed time.
- `geckit time` reads those files locally and reports totals, device and conversation breakdowns, message counts and CSV spans for a day or range.
- Assumption: This request takes up phases 1 and 2 from the handoff. The recorder, status bar and phone integration are later phases in the existing implementation plan.

## Progress

- [x] Read the existing UX and format contracts in `docs/ux/time-tracker.md` and `specs/039-time-tracker/`. The CLI is the user entry point in these phases.
- [x] Implement sender metadata and the time log, reader and CLI. The log reuses the service data directory, atomic JSON writer, and calendar date helpers. The CLI runs directly against local files, including when the service is stopped.
- [x] Check distributed skills for affected instructions and propose the feature list entry. No distributed instructions covered this command. The feature-list entry is pending approval.
- [x] Verify with fixture files, the built CLI, and the client checks. Typecheck, lint and build passed. The full test suite passed with 2,426 passing and 11 skipped. The built CLI passed its day, CSV, message range, empty day, bad date and host selection checks against temporary data. Channel adapters were verified against fixtures.

## Result

- Delivery: local working-tree changes.

## Full plan follow-up

On 2026-12-10, the remaining three phases were implemented in the working tree. The service records AI turns, accepted message metadata and desktop conversation activity. Desktop Chat displays the four daily totals and the conversations with the most Open and AI time. The paired phone records foreground conversation time, typing and dictation, and replays offline marks to the corresponding computer. The [implementation checklist](../../specs/039-time-tracker/tasks.md) records all five phases.

- The full client suite passed with 2,435 tests passed and 11 skipped. Tests covered recovery, midnight, idle, overlapping AI turns, channel attribution, privacy and phone replay, including reconnect and separation by computer.
- Client typecheck and lint, the desktop and service builds, and the mobile web build passed. The built CLI reported the fixture's totals and produced spans and daily message CSV.
- The Chat status bar preview passed light and dark layout checks, keyboard focus and Escape dismissal, the empty day, and the phone layout. The [design review](../../specs/039-time-tracker/design.md#review-evidence) records the viewport sizes.
- Native iOS and Android hardware and live channel accounts were outside this verification run. Delivery is local working-tree changes.
