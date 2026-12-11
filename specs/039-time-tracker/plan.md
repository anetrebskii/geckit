# Implementation Plan: Time tracker

**Branch**: `039-time-tracker` | **Date**: 2026-12-03 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/039-time-tracker/spec.md`

**Design handoff**: [design.md](design.md), [docs/ux/time-tracker.md](../../docs/ux/time-tracker.md), [docs/time-tracker-events.md](../../docs/time-tracker-events.md). No layout prototype; the status bar item is reviewed on the real component (design.md, Review Evidence).

## Summary

The service owns one append-only JSON Lines log per local day in `<data>/time/` and a small `open.json` of marks open now. It records AI turns by diffing session state from the list it already broadcasts, open time from the "watched" conversation it already knows, idle and lock from the desktop, and messages at the two places every message enters (Manager's `send` and the sessions `send`). Windows report typing and dictation as marks through one fire-and-forget call; the phone keeps its own outbox while offline. A pure reader turns marks into spans and totals for the status bar and the new `geckit time` product command. The channel contract gains a sender so each Manager message is linked to its channel user.

## Technical Context

**Language/Version**: TypeScript, ESM, Node 22+ (service and Electron main), React 19 (renderers)

**Primary Dependencies**: none new. Electron `powerMonitor` on desktop main; Node `fs` in the service.

**Storage**: files in the service data folder: `time/YYYY-MM-DD.jsonl` (append), `time/open.json` (temp + rename via `writeJson`, `core/configuration.ts:25`). Phone outbox in `localStorage`.

**Testing**: vitest over pure functions with recorded inputs in `client/test/fixtures/time/` (constitution III): the reader, the typing stretch detector, the session-state differ, midnight split, recovery.

**Target Platform**: macOS, Windows, Linux desktop; iOS and Android app; headless service.

**Project Type**: desktop app with an independent service, a CLI and a phone client.

**Performance Goals**: recording never blocks typing or rendering: renderer sends at most 2 calls per typing stretch; the service appends one line per event; the status bar reads today's file at most once a minute.

**Constraints**: append only; nothing leaves the computer; no text stored; a busy day under 100 KB; at most 1 minute lost on a forced quit.

**Scale/Scope**: about 600 lines per busy day; readers handle a year of files (about 365 files) for `--to` ranges.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status |
|---|---|
| I. The person's own plan | Pass. No credentials, no `claude` spawning. |
| II. One contract | Pass. New calls go into `shared/renderer-api.ts` (where the renderer contract now lives) and core methods; the phone reaches them through the remote core-call path. `PHONE_CALLS` belongs to the obsolete peer link and is not extended. |
| III. Recorded output | Pass. All counting and pairing logic is pure and tested against fixture day files; the service and renderer code around it stays thin. |
| IV. UX before pixels | Pass with a noted gap: the UX document exists; no prototype is drawn for one text item in an existing bar, it is reviewed on the real component instead (design.md). |
| V. Every system, one word | Pass. Wording names no system; device values are data, not copy. Idle and lock degrade to "not idle" where `powerMonitor` cannot tell. |
| VI. Tokens only | Pass. The status item reuses the existing `.assistant-quota` / `.stat` rules. |
| Files under ~400 lines | Pass. The time code is split into the modules listed below. |

Post-design re-check: unchanged, pass.

## Project Structure

### Documentation (this feature)

```text
specs/039-time-tracker/
├── spec.md
├── design.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── time-log.md          # the stored format (points at docs/time-tracker-events.md)
│   ├── service-calls.md     # time:mark, time:today, cli time
│   └── channel-sender.md    # ChannelSend.sender, version 2 addition
└── checklists/requirements.md
```

### Source Code

```text
client/src/
├── shared/
│   ├── time.ts                  # NEW pure: event types, pairing, spans, totals, slices, dedupe, CSV
│   └── typing-stretch.ts        # NEW pure: key times -> start/end marks (30 s gap, 2 s credit)
├── core/
│   ├── time-log.ts              # NEW day file append, header, zone line, midnight split
│   ├── time-open.ts             # NEW open.json keep, seen tick, recover at start
│   ├── time-tracker.ts          # NEW service state: marks in, AI diff, watched -> open, idle/lock, client close
│   ├── application.ts           # time:mark, time:today; wire tracker
│   ├── runtime.ts               # feed chat:sessions list to tracker (runtime.ts:184-201)
│   └── product-cli.ts           # `time` domain
├── service/
│   ├── index.ts                 # start tracker after ownDataDirectory; recover open.json
│   └── remote/access.ts         # end nothing on phone close; pass device of a remote client
├── main/
│   ├── index.ts                 # powerMonitor lock-screen/suspend -> core; idle seconds query; device
│   ├── manager.ts               # send(): message event with source, sender, thread, session
│   ├── sessions/index.ts        # send(): message event for task conversations (chat:send, channel)
│   └── channels/
│       ├── channel-api.ts       # ChannelSend.sender
│       ├── channels.ts          # pass sender and id through (channels.ts:751-771)
│       ├── slack.ts             # id = event.ts, sender = event.user
│       ├── discord.ts           # id = message.id, sender = author.id
│       └── telegram.ts          # sender from request.actor
├── renderer/src/
│   ├── time-marks.ts            # NEW thin: typing detector per composer, dictation marks, phone outbox
│   ├── chat/Composer.tsx        # call typing detector in onKeyDown/onInput/onPaste
│   ├── chat/ManagerComposer.tsx # same
│   ├── recorder.ts, dictate.ts  # dictation start/stop marks
│   ├── chat/useChat.ts          # phone only: open marks from the watched conversation and app visibility
│   └── chat/AssistantStatus.tsx # "Today" item and tooltip
└── cli/                         # nothing new: `geckit time` is a product domain
client/test/
├── time.test.ts, typing-stretch.test.ts, time-tracker.test.ts
└── fixtures/time/               # recorded day files: busy day, crash, midnight, zone change, duplicates
```

**Structure Decision**: follow the existing split. Pure logic in `shared/` (used by service, CLI and renderer), service state in `core/` beside `application.ts`, thin hooks where events already happen. No new process, no new dependency.

## Phases of delivery

1. **Channel sender** (can ship alone): `ChannelSend.sender` and `id` from Slack and Discord, kept on Manager's message. Contract doc and `docs/channel-contract.md` updated.
2. **Log and reader**: `shared/time.ts`, `core/time-log.ts`, `core/time-open.ts` with fixtures and tests; `geckit time` over fixture files.
3. **Service recording**: AI from the session diff, open from watched + idle/lock, messages, recovery, midnight. Task numbers are on `main` (`deb4b531`); marks pair by `session` and group by `task` or `manager`.
4. **Windows**: typing and dictation marks on desktop; status bar item.
5. **Phone**: phone marks, outbox, open from visibility.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Phone keeps its own outbox in `localStorage` | Marks made offline must arrive with their original times (FR-011) | The remote client's held calls expire after 60 s (`renderer/src/remote/client.ts:11`) and would drop longer offline stretches |
