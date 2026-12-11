# Research: Time tracker

Paths are under `client/src/`.

## AI turn start and end

- **Decision**: diff each session's `state` from the full list the service already emits after every change (`main/sessions/index.ts:1529` `#changed()` -> `core/runtime.ts:184-201` -> `chat:sessions`). Entering `working` writes `ai` start; leaving it (`idle`, `asks`, `failed`, `limit`) writes `ai` end. Manager's backing sessions are in that list (`manager: true`, `main/sessions/index.ts:1451`); host sessions too.
- **Rationale**: one place covers every way a turn starts (`#send` 2801, `#glance` 1626, `schedule` 1956, `'begun'` 4211, card answered 3266/3311/4258, reattach 3586) and ends (`#ended` 4371, `#asked` 4312, direct `failed` sets). `asks` ending the stretch matches FR-009 (waiting on a card is not AI time).
- **Alternatives considered**: hooking `#send` and `#ended` directly: more exact, but misses the other start paths and couples sessions code to tracking. The broadcast fires immediately after each change, so the timing error is milliseconds.

## Open time on desktop

- **Decision**: use the "watched" conversation the service already receives (`useChat.ts:564` `watching(id)`, cleared on blur at 649-658, combined across Chat and conversation windows in `main/index.ts:764-771`). Watched set = open start; cleared or changed = end. The service ends desktop marks after 5 minutes idle and on lock or suspend.
- **Rationale**: "watched" already means shown in a focused window; no new renderer code for desktop open time.
- **Idle**: the service asks desktop main over the existing `core:idle` path (`main/index.ts:532`, `service/application.ts:103`) once a minute while an open mark exists. The answer gains the idle seconds (`powerMonitor.getSystemIdleTime()`), so the end can be placed at the last input. Main forwards `lock-screen` and `suspend` as core events beside `core:resume` (`main/index.ts:1103`).
- **Alternatives considered**: renderer timers per window: duplicates what main knows and dies with the window.

## Typing and dictation

- **Decision**: a pure detector `shared/typing-stretch.ts` takes key times and returns marks; `renderer/src/time-marks.ts` runs it per composer (`chat/Composer.tsx:876`, `ManagerComposer.tsx:116`) and sends `start` at the first key and `end` (last key + 2 s, `keys`) after 30 s quiet through one fire-and-forget `time:mark` (path like `chat:read`: `shared/renderer-api.ts:357` -> `main/index.ts` `CORE_CHANNELS` -> `core/application.ts`). Dictation marks come from `useRecorder` start/stop (`recorder.ts:81,127`) and `dictate.ts:102,109`, which cover the capsule, Transcribe and composer microphone.
- **Rationale**: keys exist only in the renderer; two calls per stretch keep typing free of IPC.
- **Alternatives considered**: a call per key: needless traffic.

## Device type

- **Decision**: desktop main adds `device` from `process.platform` when forwarding `time:mark`; a remote client states its device in `link:can`, kept per channel in `service/remote/access.ts`.
- **Rationale**: the renderer never needs to know its platform name; the service trusts only the link.

## Messages and senders

- **Decision**: record at `main/manager.ts:796` `send` (every Manager source: desktop, phone, channel, cli, event, operator) and at `main/sessions/index.ts:2517` `send` for task conversations (`chat:send`, a channel's task conversation at `channels.ts:771`). `ChannelSend` gains `sender?: { id, name }`; Slack passes `event.user` and `id: event.ts`, Discord `message.author.id` and `id: message.id`, Telegram its `request.actor`. Manager keeps `sender` on its stored message.
- **Rationale**: two entry points see every message; Slack and Discord already hold the ids where they send (`slack.ts:437-460`, `discord.ts:440-488`) but pass only the name today. Passing `id` also gives them Telegram's existing protection against queuing a message twice after a restart.
- **Phone source**: `manager:sendApp` is hardcoded `'desktop'` (`main/manager.ts:638`); the remote path passes `'phone'` when the call comes over a remote channel.
- **Alternatives considered**: recording inside each channel: three copies and libraries would be missed.

## Phone outbox and open time

- **Decision**: on the phone, `time-marks.ts` keeps unsent marks in `localStorage` and the phone's own open marks with `seen`; it sends them in order when the link is up and ends its own marks as `recovered` at next start. Open on the phone = a task conversation watched while the app is visible.
- **Rationale**: the remote client's held calls expire after 60 s (`renderer/src/remote/client.ts:11`); the phone already uses `localStorage` for its state (`mobile/src/main.ts`).

## CLI

- **Decision**: `geckit time` as a product domain: `shared/product-cli.ts:3,17` and a branch in `core/product-cli.ts` (copy `speech status` at 108). The service reads its own files with the pure reader.
- **Rationale**: matches every other product command; works with the service running, and the reader is the same code the status bar uses.

## Status bar

- **Decision**: a "Today" item in `AssistantStatus.tsx` before Assistants, fed by `time:today` asked on mount, each minute while visible and on focus, the `useAccounts` pattern (`AssistantStatus.tsx:23-50`).

## Task number

- **Finding** (2026-12-10): task numbers landed in `deb4b531`. `ChatSession.number` is given by `#numbered` (`main/sessions/index.ts:1713`) before every list broadcast (`:1591`), so the session diff sees it. A task keeps its number when its first message gives it a new id (`preparedDestination`, `:1716`). Manager sessions and questions get none (`:1723`), and numbering restarts from what is left if the notes file is cleared by hand (`:1711`).
- **Decision**: pair marks by `session`; group by `task`, by `manager` (the thread id) for Manager threads, by `session` for questions. Manager's thread id is stable while its backing session changes (`previousSessions`, `main/manager.ts:85`).
- **Alternatives considered**: a hidden number for Manager threads from the task counter: rejected, it would leave gaps in the visible `T-` sequence and repeat an id that exists. Pairing by `task`: rejected, every Manager thread and question would share one key.
