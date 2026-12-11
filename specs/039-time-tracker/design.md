# Design: Time tracker

**Date**: 2026-12-03 | **Spec**: [spec.md](spec.md)
**Status**: Ready for review (not approved; Alex shaped the UX document across several rounds but has not said yes to it as a whole)

## Scope

The person sees today's own time and the AI's time in the Chat status bar, opens Activity to compare recent days, and reads any day or range with `geckit time`. Phone time is recorded with its device type. Messages from GeckIt, Slack, Discord and Telegram are recorded with how and by whom they were sent and where to find them.

## Artifacts

- UX document: [docs/ux/time-tracker.md](../../docs/ux/time-tracker.md)
- Stored events reference: [docs/time-tracker-events.md](../../docs/time-tracker-events.md)
- Layout preview: `client/src/renderer/assistant-status-preview.html?time=busy` renders the actual `AssistantStatus` and Activity sheet with fixtures.

## Decisions

- Facts, not durations: start/end marks and single events in JSON Lines, UTC times, durations on read. UX "What is stored", "Line format", "Time in the log".
- Open marks survive a sudden quit through `open.json` and `recovered` ends, not heartbeat lines. UX "Surviving a sudden quit".
- Conversation id as `session` pairs a stretch; task number as `task` and Manager thread id as `manager` group it; device type as `device`. UX "How a mark names its conversation", "Phone".
- Thresholds: 30 s typing gap, 2 s after the last key, 5 minutes idle, 1 minute refresh and `seen`. UX section 6. Alex kept 30 s and 2 s on 2026-12-03.
- AI time summed per conversation. UX "How AI time is summed".
- Messages: one `message` event with `source`, `via`, `by`, `name`, channel ids, `manager`, `session`, `task`, `chars`. Agreed in conversation on 2026-12-03; [docs/time-tracker-events.md](../../docs/time-tracker-events.md) holds the keys.

## Requirement Coverage

| Story / Requirement | Design decision or state | Validation scenario |
| --- | --- | --- |
| US1, FR-006..010, FR-015 | UX 3 States, 4 Transitions, 7 Wording | Type, dictate, open, run AI; four totals and tooltip grow within a minute |
| US2, FR-016, FR-017 | UX 2 CLI row, 7 CLI wording | `geckit time`, a range, `--spans`, empty day, bad date |
| US3, FR-004, FR-005 | UX "What is open right now" | Kill the service with a conversation open; `recovered` end at last `seen` |
| US4, FR-003, FR-011 | UX 8 Phone, fork "Phone" | Phone open with the link cut; marks arrive later with `device` |
| US5, FR-012..014 | events reference, `message` | Composer, Slack and Telegram messages to Manager carry `by`, `manager`, `session` |
| FR-001, FR-002, FR-018 | UX "Event log", 9 What is absent | Day file lines append only; nothing leaves the computer |

## Review Evidence

On 2026-12-10, the Chat browser preview exercised the actual `AssistantStatus` component with fixture totals. The four totals and ranked tooltip fit at 1440×900 and 1024×700 in light and dark themes, and at the 480×420 popped-out window size in dark mode. Tab and Shift+Tab reached the trigger. Escape dismissed the tooltip and kept focus on the trigger. The empty fixture displayed four zero totals and both empty messages. The phone preview hid the Today totals.

The Activity follow-up was reviewed in the same preview. Light 1440×900 and dark 1440×900 show the whole sheet. At dark 1024×700 and 480×420 the sheet scrolls vertically and keeps the Done button visible. The range, chart metric, date menu, chart bars, arrow navigation, empty day, Retry, Escape and Done were exercised with fixture data. See [Apple's guidance on charts](https://developer.apple.com/design/human-interface-guidelines/charts) and [design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles).

## Open Decisions

- Alex's approval of the UX document as a whole.

## Planning Handoff

- Preserve the exact wording in UX section 7 and the thresholds in section 6.
- The desktop uses the shared renderer API and local service calls. The paired phone negotiates `timeMarks` on its remote connection and replays batches to the paired service. The channel contract carries an optional `ChannelSend.sender`.
- Task numbers are on `main` (`deb4b531`). Manager threads and questions have none; Manager marks use the thread id, never shown.
