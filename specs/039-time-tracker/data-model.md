# Data model: Time tracker

The stored format, every key and its meaning, is [docs/time-tracker-events.md](../../docs/time-tracker-events.md). This file covers the in-memory shapes and rules built on it.

## TimeEvent (one log line)

A union by `kind`:

- `file`: `v`, `date`, `zone`. First line of a day file.
- `zone`: `at`, `zone`.
- Mark: `at`, `kind` in `open | typing | dictation | ai`, `phase` in `start | end`, `task`, optional `device`, `folder` (start), `keys` (typing end), `recovered` (end).
- `message`: `at`, `source`, `via`, optional `by`, `name`, `chat`, `thread`, `id`, `manager`, `session`, `task`, `device`, `chars`.

Validation on write: `at` is UTC ISO; `task` is a non-negative integer; `device` only on `open`, `typing`, `dictation` and GeckIt `message`; no `null` values. On read, unknown `kind` and keys are ignored; an unknown `v` refuses the file.

## Mark key

`kind` + `task` + `device` (no device for `ai`). A start and the next end with the same key form a **Span**: `kind`, `task`, `device`, `folder`, `start`, `end`, `seconds`, `keys`, `recovered`.

## OpenState (`open.json`)

`{ v, open: [{ kind, task, device?, folder?, start, seen }] }`. Changes:

| Event | Change |
|---|---|
| Mark start | Add entry, `seen` = now |
| Mark end | Remove entry |
| Minute tick | `seen` = now on every entry |
| Local midnight | Append end to old day, start to new day, keep entry with new `start` |
| Service start | Append `end` with `recovered`, `at` = `seen` for every entry; empty the list |

## Pairing rules

1. Sort a day's events by `at`, stable.
2. A start opens its key; a second start on an open key closes the first at the second's `at` (`recovered`).
3. An end with no open start is ignored.
4. A start left open is running if `open.json` has it (counts to now), otherwise skipped and counted in `skipped`.
5. Messages dedupe on `via` + `chat` + `id`; the first wins.

## DayTotals (status bar and CLI)

`typing`, `dictation`, `open`, `ai` in seconds; `keys`; per `device` for the person's kinds; per `task` (open, ai, typing, messages); messages by `via` with `chars` and distinct threads; `skipped`; top 5 tasks by open and by AI.

## Phone outbox

`localStorage` key `geckit.time.outbox` per server: an ordered list of TimeEvents not yet accepted, plus the phone's own open entries with `seen`. Removed only after the service acknowledges.
