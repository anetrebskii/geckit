# Quickstart: validating the time tracker

Prerequisites: `client/` dependencies installed; task numbers on `main`. Use the source build (`npm run dev`), whose data folder is `geckit-local`, so the installed app's log is untouched. On macOS the log is then in `~/Library/Application Support/geckit-local/time/`.

## Unit tests (no app, no account)

```bash
cd client && npx vitest run test/time.test.ts test/typing-stretch.test.ts test/time-tracker.test.ts
```

Expected: pairing, recovery, midnight split, zone change, message dedupe and CSV match the fixtures in `client/test/fixtures/time/`.

## Scenarios in the running app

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
