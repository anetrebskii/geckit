# Design: Time tracker

**Date**: 2026-12-03 | **Spec**: [spec.md](spec.md)
**Status**: Ready for review (not approved; Alex shaped the UX document across several rounds but has not said yes to it as a whole)

## Scope

The person sees today's own time and the AI's time in the Chat status bar, reads any day or range with `geckit time`, and keeps a durable per-day event log they can slice with their own tools. Phone time is recorded with its device type; the phone shows no totals. Messages from GeckIt, Slack, Discord and Telegram are recorded with how and by whom they were sent and where to find them. Out of scope: Correct tab time, a history screen, any Settings switch, sending times off the computer.

## Artifacts

- UX document: [docs/ux/time-tracker.md](../../docs/ux/time-tracker.md)
- Stored events reference: [docs/time-tracker-events.md](../../docs/time-tracker-events.md)
- Layout prototype: not drawn. The only visible addition is one text item ("Today" and four totals) in the existing status bar, plus its tooltip. It is reviewed on the real `AssistantStatus` component in the browser preview during implementation instead (see Review Evidence).

## Decisions

- Facts, not durations: start/end marks and single events in JSON Lines, UTC times, durations on read. UX "What is stored", "Line format", "Time in the log".
- Open marks survive a sudden quit through `open.json` and `recovered` ends, not heartbeat lines. UX "Surviving a sudden quit".
- Task number as `task`, device type as `device`. UX "How a mark names its conversation", "Phone".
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

None yet. Planned: the status bar item in the Chat browser preview with a narrow mock of the totals call, at 1440x900 and 1024x700, light and dark, with keyboard focus showing the tooltip, and the bar at its narrowest width. Recorded here during implementation.

## Open Decisions

- Alex's approval of the UX document as a whole.

## Planning Handoff

- Preserve the exact wording in UX section 7 and the thresholds in section 6.
- Shared contracts touched: `client/src/shared/api.ts` (record and read calls, status totals), the channel contract (`ChannelSend` gains a sender), `phoneCalls()` for the phone's record call.
- Depends on task numbers landing on `main` first.
