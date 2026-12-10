# Time tracker events

Status: draft, not implemented. Behaviour and wording: [ux/time-tracker.md](ux/time-tracker.md).

The time tracker keeps facts, not durations: something started, something ended, a message was sent. Every total and slice is calculated when the files are read. Nothing is rewritten, and nothing anyone typed or said is stored.

## Where it is stored

Everything lives in the service's data folder, under `time/`.

| Platform | Data folder |
|---|---|
| macOS | `~/Library/Application Support/geckit/` |
| Windows | `%APPDATA%\geckit\` |
| Linux | `$XDG_CONFIG_HOME/geckit/` or `~/.config/geckit/` |
| Any, overridden | `$GECKIT_DATA` |
| Run from source (`npm run dev`) | `geckit-local` beside the installed folder |

| File | What | Written by |
|---|---|---|
| `time/YYYY-MM-DD.jsonl` | The day's log, one event per line, append-only. The date is the local date in the person's time zone | The service |
| `time/open.json` | What is open right now, with the last minute each was seen. Rewritten (temporary file, then rename) on every start and end and once a minute while anything is open | The service |
| On the phone | Events made while the link to the service is down, plus the phone's own open marks; sent to the service and removed once delivered | The phone app |

Retention: forever. A busy day is about 60 KB.

Only the service writes to `time/`. Desktop windows and the phone send their events to it, so the CLI, the status bar and every device read one log.

## Line format

JSON Lines: one flat object per line. Times are UTC with `Z`.

```
{"kind":"file","v":1,"date":"2026-12-03","zone":"America/New_York"}
{"at":"2026-12-03T14:00:00Z","kind":"open","phase":"start","task":412,"device":"mac","folder":"/Users/alex/Projects/mine/geckit"}
{"at":"2026-12-03T14:00:05Z","kind":"ai","phase":"start","task":412,"folder":"/Users/alex/Projects/mine/geckit"}
{"at":"2026-12-03T14:00:11Z","kind":"typing","phase":"start","task":412,"device":"mac"}
{"at":"2026-12-03T14:00:48Z","kind":"typing","phase":"end","task":412,"device":"mac","keys":212}
{"at":"2026-12-03T14:00:49Z","kind":"message","source":"desktop","via":"geckit","by":"you","device":"mac","session":"<session id>","id":"a3f9c1d2-7b1e-4f0a-9c2d-5e8f1a2b3c4d","task":412,"chars":96}
{"at":"2026-12-03T14:10:12Z","kind":"ai","phase":"end","task":412}
{"at":"2026-12-03T15:20:11Z","kind":"message","source":"channel","via":"slack","by":"U04ABCD12","name":"Alex","chat":"C07AB12","thread":"1764775100.000200","id":"1764775211.004300","manager":"<thread id>","session":"<session id>","task":412,"chars":184}
{"at":"2026-12-03T14:41:00Z","kind":"open","phase":"end","task":412,"device":"mac","recovered":true}
```

## Events

| `kind` | Shape | When it is written | Source |
|---|---|---|---|
| `file` | first line | The first event of the day | Service |
| `zone` | single | The computer's time zone changed during the day | Service |
| `open` | `start` / `end` | A task's conversation is shown in a focused window and the person is not idle; ends on blur, another task, board, 5 minutes idle, lock, sleep or quit | Desktop Chat, phone |
| `typing` | `start` / `end` | First key in a composer; ends 2 s after the last key, once 30 s pass without one | Desktop Chat, phone |
| `dictation` | `start` / `end` | Recording in the capsule, Transcribe tab or composer microphone starts / stops | Desktop, phone |
| `ai` | `start` / `end` | The AI starts / finishes a turn in a task: answered, stopped, failed, or stopped on a permission card or question. Waiting for a slot is not counted | Service |
| `message` | single | A message reaches a task or Manager: from the GeckIt composer, Slack, Telegram or Discord, an agent's `geckit manager` call, a scheduled run or GeckIt itself | Service |

## Keys

| Key | On | Meaning |
|---|---|---|
| `at` | every event but `file` | When it happened, UTC. For a `typing` end, 2 s after the last key |
| `kind` | every event | See the table above |
| `phase` | `open`, `typing`, `dictation`, `ai` | `start` or `end` |
| `task` | all but `file`, `zone` | Task number, as shown on its card. `0` for a composer or recording with no task yet (New task, capsule, Transcribe) or a Manager thread not tied to a task |
| `device` | `open`, `typing`, `dictation`; `message` from GeckIt | `mac`, `windows`, `linux`, `iphone`, `android`. Absent on `ai` (runs in the service) and on channel messages (the channel does not say) |
| `folder` | `start` of a task's first span | The task's project folder, so per-project slices survive the task being deleted |
| `keys` | `typing` end | Keys that changed the text, Backspace and Delete included; a paste counts as one; never what was typed |
| `recovered` | `end` | The app did not write this end when it happened because it was killed; `at` is the last minute the event was known to be open |
| `source` | `message` | How it was sent: `desktop`, `phone`, `channel`, `cli` (an agent), `event` (a scheduled run or notice), `operator` (GeckIt itself). Only messages with a person in `by` count as the person's |
| `via` | `message` | `geckit`, `slack`, `telegram`, `discord` |
| `by` | `message` from a person | The sender's own id in that channel: Slack user id, Discord user id, Telegram user id; `you` for GeckIt's composer. Absent for `cli`, `event`, `operator` and for channel libraries that do not pass a sender |
| `name` | `message` from a channel | The sender's display name as the channel showed it then; for reading only, slices use `by` |
| `manager` | `message` to Manager | The GeckIt Manager thread it went to |
| `session` | `message` | The conversation that took it. With `at` it finds the message in GeckIt for good: the first message in that conversation at or after `at` |
| `chat` | `message` from a channel | The channel's own id of the channel or chat |
| `thread` | `message` from Slack | The thread's `ts`, so slices by Slack thread work |
| `id` | `message` | The message's own id: Slack `ts`, Discord message id, Telegram `message_id`, or the id Manager gave it. With `via` and `chat` it is unique; a repeat is ignored. Manager's inbox keeps the last 300 messages, so `id` finds recent ones there; `session` and `at` find any |
| `chars` | `message` | Length of the message; never its text |
| `v` | `file` | Format version |
| `date` | `file` | The local date the file covers |
| `zone` | `file`, `zone` | IANA time zone name |

## `open.json`

```
{"v":1,"open":[{"kind":"open","task":412,"device":"mac","folder":"/Users/alex/Projects/mine/geckit","start":"2026-12-03T14:00:00Z","seen":"2026-12-03T14:41:00Z"}]}
```

| What died | Who notices | End written |
|---|---|---|
| A desktop window or the desktop app, service alive | The service, when the client's link closes | At once, `recovered` |
| The service or the computer | The service at its next start, from `open.json` | `at` = `seen`, `recovered` |
| The phone app | The phone at its next start, from its own copy | Its `seen`, `recovered` |

## Reading rules

- A span is a `start` to the next `end` with the same `kind`, `task` and `device`.
- A `start` still in `open.json` is running and counts to now.
- A `start` with no end anywhere is not counted; `geckit time` reports how many it skipped.
- Lines are not strictly in time order; sort by `at`.
- Across local midnight an open event ends in the old day's file and starts again in the new one at that moment.
- AI time is summed per task, so it can exceed the hours in a day.

## Extending

- A new activity is a new `kind`; a new detail is a new key. Readers ignore what they do not know.
- A key never changes its meaning or type; a new meaning is a new key.
- `v` changes only for a change old readers cannot ignore; a reader refuses a `v` it does not know.
- Optional keys are left out, never `null`.

## Reading it

- `geckit time [date|today|yesterday] [--to date]`: totals, per device, per task, message counts by `via`.
- `geckit time --spans`: every calculated span and message as CSV.
- The files themselves: `jq`, DuckDB (`read_json('time/*.jsonl')`), pandas.

## Not stored

Text typed, dictated or sent; message contents from any channel; conversation titles (read from the board when shown); anything sent off the computer.
