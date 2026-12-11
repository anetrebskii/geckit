# Quickstart: validating the time tracker

Prerequisites: `client/` dependencies installed. Use the source build (`npm run dev`), whose data folder is `geckit-local`, so the installed app's log is untouched. On macOS the log is then in `~/Library/Application Support/geckit-local/time/`.

## Log and CLI checks (no app or account)

```bash
cd client && npx vitest run test/time.test.ts test/time-tracker.test.ts test/time-outbox.test.ts
```

Expected: pairing, recovery, midnight split, zone change, message deduplication and CSV match the fixture and temporary logs. To try the built CLI, run this from `client/` after `npm run build`.

```bash
time_fixture_dir=$(mktemp -d)
mkdir "$time_fixture_dir/time"
cp test/fixtures/time/2026-12-03.jsonl "$time_fixture_dir/time/"
GECKIT_DATA="$time_fixture_dir" node out/main/cli.js time 2026-12-03
GECKIT_DATA="$time_fixture_dir" node out/main/cli.js time 2026-12-03 --spans
```

The fixture reports 15 minutes open, 10 minutes of AI work, two Slack messages and one skipped start.

## Scenarios for the recording and UI phases

| # | Do | Expect |
|---|---|---|
| 1 | Fresh day, open Chat | Status bar: "Today  Typing 0m  Dictation 0m  Open 0m  AI 0m" |
| 2 | Open a task, wait 3 minutes using the computer | `open` start in today's file; Open shows 3m within a minute |
| 3 | Type, pause 15 s, type, then stop for 30 s | One `typing` start and one end with `keys`; end `at` = last key + 2 s |
| 4 | Dictate 20 s from the composer microphone | `dictation` start and end |
| 5 | Send a message so the AI works, let it finish | `message` with `source` `desktop`, `by` `you`; `ai` start and end |
| 6 | Leave the computer 6 minutes | `open` end at the last input, not at 6 minutes |
| 7 | Kill the service (`kill -9`) with a task open, start it again | `open` end with `recovered`, within a minute of the kill |
| 8 | Message Manager from Slack and Telegram | `message` events with `via`, `by` = channel user id, `manager`, `session` |
| 9 | Phone: open a task, cut the network 2 minutes, restore | Phone marks arrive with `device` `iphone`/`android` and original times |
| 10 | `geckit-local time`, `--spans`, a range with `--messages` | Totals equal the sum of `--spans` rows |

Record results and the status bar review (light, dark, 1440x900, 1024x700, focus on the tooltip) in [design.md](design.md).
