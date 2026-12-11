---
type: spec
status: draft
owner: Alex
created: 2026-11-27
---

# UX: time tracker

## 1. Why

GeckIt does not know how much of a day the person spent with it. Typing instructions, dictating them and reading open conversations are the person's own working time, and today it leaves no trace: at the end of a day or a week there is no answer to "how long did I spend on this", for the whole day or for one task. Nor does it say how long the AI worked for the person that day. The time tracker records both as events kept per local day, shows today's totals along the bottom of Chat and gives any day's totals through `geckit time`.

### Path to the result

- **Entry and result:** nothing to set up. From the first start after the update, GeckIt records events on its own; the person sees today's totals in the Chat status bar and reads any earlier day with `geckit time <date>`.
- **Readiness:** no dependency. Ready means the status bar shows "Today" with four totals; on a new day they start at 0m.
- **Decisions and order:** none for the person. What counts is decided here (section 6), not in Settings.
- **Shape:** one read-only item in an existing bar plus one CLI command. A Settings screen or a separate window is worse: there is nothing to configure, and a window would be one more thing to open to learn a number that fits in a line.
- **First launch and return:** the first day after the update shows only time since the update. Quitting and starting again continues the same day's totals. There is no setup to change or repair.

## 2. What is added

| Surface | What appears | When visible |
|---|---|---|
| Chat window status bar (existing, `AssistantStatus`), right side before Assistants | "Today" with Typing, Dictation, Open and AI totals | Always on desktop Chat, board and conversation |
| Tooltip of that item | Today's totals, the conversations open longest today and the conversations the AI worked on longest today, up to 5 each, with their time | Hover or keyboard focus |
| CLI `geckit time` (new) | Totals for one day or a range, per conversation for Open and AI; `--spans` prints every calculated span as CSV (`kind,task,device,folder,start,end,seconds,keys`) for any other slice | When run |
| Service data folder (new) | `time/<YYYY-MM-DD>.jsonl`, an append-only log of start and end marks, format below | Not visible in the app |

### Event log

The log holds facts, not durations: something started, something ended. Every duration, total and slice is calculated when the log is read, so any later question (per task, per hour, typing per AI hour) can be answered from the same file without changing what was recorded. Lines are only ever appended; nothing is rewritten.

One file per local day, `time/2026-11-27.jsonl`, JSON Lines, one flat object per line. Every line stands on its own: it can be grepped, cut out or loaded by `jq`, DuckDB or pandas without the rest of the file.

```
{"kind":"file","v":1,"date":"2026-11-27","zone":"America/New_York"}
{"at":"2026-11-27T14:00:00Z","kind":"open","phase":"start","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"mac","folder":"/Users/alex/Projects/mine/geckit"}
{"at":"2026-11-27T14:00:05Z","kind":"ai","phase":"start","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"folder":"/Users/alex/Projects/mine/geckit"}
{"at":"2026-11-27T14:00:11Z","kind":"typing","phase":"start","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"mac"}
{"at":"2026-11-27T14:00:48Z","kind":"typing","phase":"end","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"mac","keys":212}
{"at":"2026-11-27T14:10:12Z","kind":"ai","phase":"end","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412}
{"at":"2026-11-27T14:41:00Z","kind":"open","phase":"end","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"mac","recovered":true}
{"at":"2026-11-27T16:10:10Z","kind":"open","phase":"start","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"iphone","folder":"/Users/alex/Projects/mine/geckit"}
```

| Key | Meaning |
|---|---|
| `kind` | `open` conversation open by the person, `typing` keys in a composer, `dictation` a recording, `ai` the AI running a turn, `message` a message sent to a task or Manager (single event, no `phase`), `file` the first line with the format version, `zone` the time zone changed |
| `phase` | `start` or `end` |
| `at` | UTC, always with `Z`; no arithmetic on offsets when reading |
| `zone` | The computer's time zone (IANA name), on the `file` line and on a `zone` line written when it changes during the day; only used to show local hours and to choose the day file |
| `session` | The conversation's id; a start and its end share it. Absent where there is no conversation yet (New task before its first message, capsule, Transcribe) |
| `task` | The task's number, `T-142` stored as `142`. Absent on Manager threads and questions, which have no number |
| `manager` | On a Manager thread: the thread's id, stable while its `session` changes; never shown |
| `device` | Where the person was: `mac`, `windows`, `linux`, `iphone`, `android`. Not on `ai` marks: the AI runs in the service, not on a device the person holds |
| `folder` | On `start` marks only, so per-project slices work after the task is deleted |
| `keys` | On `typing` `end` only: keys that changed the text, Backspace and Delete included, a paste counting as one; never what was typed |
| `source`, `via`, `by`, `name`, `chat`, `thread`, `id`, `manager`, `session`, `chars` | On `message` only: how it was sent (`desktop`, `phone`, `channel`, `cli`, `event`, `operator`), from where (`geckit`, `slack`, `discord`, `telegram`), the sender's own id in that channel (`you` for GeckIt's composer) and display name, the channel's chat, thread and message ids, the Manager thread and session that took it, and its length; never its text. Full list in [time-tracker-events.md](../time-tracker-events.md) |
| `recovered` | On an `end` the app did not write at the time, because it was killed; its `at` is the last moment the mark was known to be open |

Extending it:

- A new kind of activity is a new `kind` value; a new detail is a new key. Readers ignore kinds and keys they do not know, so old readers keep working on new files and new readers on old ones.
- A key never changes its meaning or type. A changed meaning is a new key.
- `v` in the first line changes only for a change old readers cannot ignore; the reader refuses a `v` it does not know instead of miscounting.
- Optional keys are left out, never written as `null`.

### What is open right now

The log gets only real starts and ends. What is open at this moment lives apart, in `time/open.json`, which the service rewrites (write to a temporary file, then rename) when a mark starts or ends and once a minute while anything is open:

```
{"v":1,"open":[{"kind":"open","session":"7f3a0c2e-5b1d-4e8a-9c6f-0d2b7a1e4f90","task":412,"device":"mac","folder":"/Users/alex/Projects/mine/geckit","start":"2026-11-27T14:00:00Z","seen":"2026-11-27T14:41:00Z"}]}
```

`seen` is the last minute the service knew the mark was still open. When GeckIt is killed, nothing more is written; at the next start the service appends an `end` with `"recovered":true` and `at` equal to `seen` for every mark still in the file, then empties it. At most a minute is lost.

Who ends what when something dies:

| What died | Who notices | End written |
|---|---|---|
| Chat window or desktop app, service alive | The service, when that client's link closes | At once, `at` = when the link closed, `recovered` |
| The service or the whole computer | The service at its next start, from `open.json` | `at` = `seen`, `recovered` |
| The phone app | The phone at its next start, from its own copy of open marks | `at` = its own `seen`, `recovered`, sent with its held marks |

The phone is not ended by the service when its link drops: a phone on a bad network is still in use, and its own marks arrive later.

Rules for reading, so the writer stays a plain append:

- A duration is from a `start` to the next `end` with the same `kind`, `session` and `device`. Time is grouped by `task`, by `manager` for Manager threads and by `session` for questions.
- A start in today's file with no end and still in `open.json` is running: counted to now.
- A start with no end anywhere (`open.json` lost too) is not counted; `geckit time` says how many such starts it skipped rather than guess their length.
- An end's `at` is when the thing ended, which for typing is 2 s after the last key; it is written 30 s later, so lines are not strictly in time order and the reader sorts by `at`.
- Across local midnight the writer appends an `end` to the old day and a `start` to the new one, both with `at` = the UTC moment of that midnight in the current zone.

A busy day of about 300 open, typing and AI spans is roughly 600 lines, about 90 KB, about 33 MB a year.

```mermaid
block-beta
  columns 2
  h1["New day, nothing yet"] h2["During the day"]
  s1["Today  Typing 0m  Dictation 0m  Open 0m  AI 0m"] s2["Today  Typing 1h 12m  Dictation 8m  Open 3h 40m  AI 6h 20m"]
  c1["Assistants >"] c2["Assistants >"]
  style s1 fill:#e5e7eb,stroke:#9ca3af
  style s2 fill:#e5e7eb,stroke:#9ca3af
```

## 3. States

| State | When it occurs | What the user sees | What to do |
|---|---|---|---|
| Nothing today | No event closed or open on this local date | "Today" Typing 0m, Dictation 0m, Open 0m, AI 0m | Nothing, work as usual |
| Counting | At least one event today | Totals rounded down to minutes, refreshed each minute and when an event closes | Nothing; hover for the breakdown |
| Typing | Keys pressed in a composer with gaps under 30 s | Nothing extra; Typing grows at the next refresh | Nothing |
| Dictating | Capsule, Transcribe tab or composer microphone recording | Nothing extra; Dictation grows at the next refresh | Nothing |
| Conversation open | A conversation is shown in a focused Chat window and the computer was used in the last 5 minutes | Nothing extra; Open grows at the next refresh | Nothing |
| AI working | A conversation's assistant is running a turn (the card shows it working), on this computer or a host, whether or not any window is open | Nothing extra; AI grows at the next refresh | Nothing |
| Paused | Chat window unfocused, minimised, board shown without a conversation, computer idle 5 minutes, screen locked or asleep | Nothing; Open stops growing | Nothing, it resumes on return |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef going fill:#dbeafe,stroke:#2563eb,color:#111827

  state "Paused" as paused
  state "Conversation open" as open
  state "Typing" as typing
  state "Dictating" as dictating
  state "AI working" as working

  [*] --> paused
  paused --> open: conversation shown
  open --> paused: blur or idle
  open --> open: other conversation
  paused --> typing: key in composer
  open --> typing: key in composer
  typing --> paused: 30 s no keys
  paused --> dictating: recording starts
  dictating --> paused: recording stops
  paused --> working: turn starts
  working --> paused: turn ends

  class paused quiet
  class open,typing,dictating,working going
```

Open, Typing, Dictating and AI working are tracked independently: typing in an open conversation counts as both Typing and Open, and an open conversation whose assistant is working counts as both Open and AI. AI working is tracked per conversation, so several working at once each count. The diagram shows each track's own transitions; they run in parallel.

| From | Event | To | What the user sees |
|---|---|---|---|
| Paused | A conversation is shown in the Chat window while it is focused and the computer is not idle | Conversation open | Nothing |
| Conversation open | Another conversation is opened | Conversation open (new event for that conversation) | Nothing |
| Conversation open | The window loses focus, is minimised or hidden, the board is shown with no conversation, the conversation is closed | Paused | Nothing |
| Conversation open | 5 minutes without keyboard or mouse input anywhere on the computer, by itself | Paused, the event ends at the last input | Nothing; Open drops back if it had counted the idle minutes live |
| Conversation open | Screen locked, computer sleeps, GeckIt quits | Paused | Nothing |
| Paused or Conversation open | Key pressed in any composer (conversation, New task, Manager) | Typing | Nothing |
| Typing | 30 s with no key in a composer, by itself | Paused for typing, the event ends 2 s after the last key | Nothing |
| Typing | Message sent, window loses focus | Typing continues until 30 s pass | Nothing |
| Paused | Recording starts in the capsule, Transcribe tab or composer microphone | Dictating | Nothing beyond the existing recording UI |
| Dictating | Recording stops or is cancelled | Paused for dictation | Nothing |
| Paused (for that conversation) | The service starts a turn in the conversation: a message sent, a queued message taking its slot, a scheduled run, a Manager or channel message, by itself | AI working | The card's existing working state; AI grows at the next refresh |
| AI working | The turn ends: answered, stopped, failed, waiting on a permission card or a question, by itself or by Stop | Paused (for that conversation) | The card's existing state; AI stops growing |
| AI working | The process or host connection is lost and the service marks the conversation not working | Paused | The card's existing state |
| Any | Local midnight passes, by itself | Same state; each open mark is ended in the old day and started in the new day at the moment of local midnight | Totals return to 0m plus the minutes after midnight |
| Any | Minute passes, by itself | Same | Totals refresh |

## 5. What stays silent

| State | Why not shown |
|---|---|
| Typing or dictating right now | The person knows they are typing; a live indicator would draw the eye while typing |
| Paused for idle or blur | It resumes by itself, and the person cannot do anything useful about it |
| A write to the day file failed | Totals keep counting in memory; the error goes to the existing error report, a banner would interrupt work for a statistic |
| A conversation waiting for a slot or for a permission answer | It is not working; showing waiting time as AI time would hide that the AI was blocked |
| Background commands still running after a turn ends | The card shows them already; they are the program's time, not the assistant's turn |
| Seconds | A ticking clock makes the bar move all the time; minutes are enough for a day's account |

## 6. Thresholds and time

```mermaid
flowchart LR
  A["key pressed<br/>typing event starts"] --> B["under 30 s to next key<br/>same event"] --> C["30 s without a key<br/>event ends 2 s after last key"]
  style A fill:#dbeafe,stroke:#2563eb,color:#111827
  style B fill:#dbeafe,stroke:#2563eb,color:#111827
  style C fill:#e5e7eb,stroke:#9ca3af,color:#111827
```

| Number | Value | Why |
|---|---|---|
| Gap that ends typing | 30 s | Pauses to think mid-instruction are part of writing it; half a minute without a key means reading or doing something else |
| Credit after the last key | 2 s | The last word takes about that long to finish; without it a one-word reply counts as 0 |
| Idle that ends Open | 5 minutes | Reading a long answer without touching anything takes a few minutes; longer means the person left the desk |
| Refresh of the totals | 1 minute | Totals are shown in minutes |
| `seen` update in `open.json` while a mark is open | 1 minute | A crash or forced quit loses at most a minute; a rename a minute costs nothing; nothing is written while nothing is open |
| Conversations in the tooltip | 5 per list | The day's main tasks; the full list is in `geckit time` |
| Retention | Forever | A day file is about 90 KB, about 33 MB a year; history is the point |

## 7. Wording

| State | Text |
|---|---|
| Status bar label | "Today" |
| Typing total | "Typing 1h 12m" (under an hour "Typing 12m", nothing "Typing 0m") |
| Dictation total | "Dictation 8m" |
| Open total | "Open 3h 40m" |
| AI total | "AI 6h 20m" |
| Tooltip first line | "Your time in GeckIt today" |
| Tooltip totals | "Typing 1h 12m · Dictation 8m · Conversations open 3h 40m · AI working 6h 20m" |
| Tooltip AI note, when conversations overlapped | "AI time adds up each conversation, so it can exceed the hours in the day." |
| Tooltip conversations header | "Open longest:" |
| Tooltip with no conversation today | "No conversation open yet today." |
| Tooltip AI header | "AI worked longest on:" |
| Tooltip with no AI turn today | "The AI has not worked yet today." |
| Tooltip last line | "Earlier days: geckit time <date>" |
| CLI day header | "2026-11-27, Thursday" |
| CLI totals | "Typing 1h 12m", "Dictation 8m", "Open 3h 40m", "AI 6h 20m" |
| CLI device split | "  Mac 2h 50m  iPhone 50m" under Open, Typing and Dictation when more than one device recorded |
| CLI messages | "Messages 47  6,920 chars", then one line per `via`: "  Slack 11  1,630 chars  3 threads" |
| CLI per conversation | "  #412  1h 05m open  2h 30m AI  <project>  <conversation title>" |
| CLI empty day | "Nothing recorded on 2026-11-26." |
| CLI bad date | "Give a date as YYYY-MM-DD, or today, yesterday." |

## 8. Edge cases

- **Empty:** a day with no events shows 0m everywhere; the CLI says "Nothing recorded on <date>."
- **Everything at once:** dictating into a composer of an open conversation counts Dictation and Open; key presses during that recording count Typing too. Totals are separate and never summed into one figure, so nothing is counted twice in a total.
- **Two Chat windows:** only the focused window counts Open; a conversation in a separate conversation window counts while that window is focused.
- **Interrupted:** GeckIt is killed: at its next start the service appends a `recovered` end at the mark's last `seen`, at most a minute early. If only the desktop app died, the service ends its marks the moment the link closes. Sleep or lock appends the end at that moment.
- **Killed and never started again that day:** the end is appended to that day's file at the next start, whenever it is; until then `geckit time` counts the span to its `seen` from `open.json`.
- **Repeat:** opening the same conversation again starts a new event; the CLI and tooltip sum events per conversation.
- **Midnight:** an open mark is ended in the old file and started in the new one at the moment of local midnight, so each file reads on its own.
- **Clock change or time zone travel:** `at` is UTC, so durations never jump at a daylight saving change. The day file is the local date in the zone at the time of the mark; a change of zone appends a `zone` line, so a slice by local hour uses the zone the person was really in.
- **Deleted or hidden conversation:** its time stays in the day total; the CLI shows its task number and folder where no title is known.
- **Conversation on a host:** counts like a local one; time is the person's, measured on this computer.
- **Parallel AI work:** six conversations working for an hour add 6h to AI. The total says how much AI work was done, not how long the person waited.
- **AI working while GeckIt desktop is closed:** the service records it; the next Chat window shows it in today's total.
- **Service restart mid-turn:** a turn reattached after restart continues as a new event; the gap while the service was down is not counted.
- **Phone:** the phone records open, typing and dictation like the desktop, with its own `device`, and sends each mark to the service over its existing link. A mark made while the link is down is held on the phone with its own time and appended when the link returns; the reader sorts. The phone shows no totals (it has no status bar); `geckit time` and `--spans` include its time and can split by device.
- **Same task on two devices at once:** each device has its own open mark; totals add them, `--spans` keeps them apart.

## Activity dashboard

Select Today in desktop Chat to open Activity. Hover and keyboard focus show the compact summary. Activity opens on By day with the last seven days and today selected. Choose 30 days for a wider range, or enter any past End date and press Go. Today returns to the current range.

- **By day** lists every date in the range, including days with zero activity. Columns show Typing, Dictation, Open, AI work and Messages. Select a date to open its task report.
- **By task** shows every task and conversation with time or messages on the selected date, with its title, task number and folder when available. The task date menu moves between days in the range. Select a task title to see its own daily rows across the range. All tasks returns to the selected day's list. An empty list says “No task activity on this day.”
- **Trend** charts Typing, Dictation, Open, or AI work against a zero baseline. Select a bar to change the day. Left and Right move between days in the chart.

The selected day's four totals, rankings and message counts by channel remain available. Done or Escape closes Activity and returns focus to Today.

The sheet says “Loading activity…” while it reads, “Couldn’t load activity.” with a Retry button on failure, and “No activity recorded for this day.” for a day without time or messages. An empty day keeps the range and date controls available. The log stays on the local computer. Opening the sheet, changing the range or end date, or retrying requests the report.

## 9. What is deliberately absent

| Not doing | Why |
|---|---|
| Correct tab time | Not chosen; Correct is seconds per use |
| A Settings switch | Nothing leaves the computer and nothing is configurable; a switch for a local count adds a decision with no benefit |
| Any text of what was typed or said | Only times and conversation ids are kept |
| More than 30 days at once in Activity | Choose an earlier end date for older windows or use `geckit time` for longer ranges |
| Editing or deleting marks in the app | The log is append-only by design; the files are plain text in the data folder |
| Storing durations or daily totals | Totals are calculated from the marks; a stored total cannot be sliced again |
| A packed text format (seconds since midnight, one-letter codes) | Saved about 30 MB a year and cost readability, self-contained lines and room for new fields |
| Sending the times anywhere, including analytics | Personal work record; analytics consent covers usage counts, not this |
| One combined "total time" figure | Typing overlaps Open and AI overlaps everything; a sum would count the same minutes twice |
| AI time as wall-clock "any AI working" | Hides how much was done in parallel; per-conversation sums answer "how long did the AI spend on this task" |

## 10. Forks

### What counts as typing

| Option | Verdict |
|---|---|
| Composer keystrokes, events closed by a 30 s gap | yes |
| Time a composer has focus | no |
| Dictation inside Typing | no, separate total |

**Why:** focus stays on a composer while the person reads; key presses are the only sign of writing. Alex chose composer typing and dictation as separate kinds.

### What counts as card active

| Option | Verdict |
|---|---|
| Conversation open and focused by the person | yes |
| Agent working on the card | yes, as its own AI total |

**Why:** Alex first chose the person's own open time, then asked to track how long the AI worked as well. The two are kept apart because they measure different things.

### How AI time is summed

| Option | Verdict |
|---|---|
| Sum of every conversation's turn time | yes |
| Wall-clock time any conversation was working | no |

**Why:** the per-conversation sum answers "how much did the AI spend on this task" and adds up across tasks; the tooltip says it can exceed the day.

### Who records AI time

| Option | Verdict |
|---|---|
| The service, where turns run | yes |
| The Chat window | no |

**Why:** turns run with no window open (scheduled runs, Manager, channels, phone); only the service sees them all.

### Where totals are seen

| Option | Verdict |
|---|---|
| Chat status bar for today, Activity for recent days, CLI for arbitrary dates | yes |
| Settings screen | no |

**Why:** Alex's choice; the status bar is already where account-wide numbers live.

### What is stored

| Option | Verdict |
|---|---|
| Spans with a duration written when they end | no |
| Start and end marks, durations calculated on read | yes |

**Why:** Alex's correction: marks keep every slice possible later, a duration fixes one interpretation at write time. Reversed from the first draft, which stored spans.

### Surviving a sudden quit

| Option | Verdict |
|---|---|
| Heartbeat lines in the log every minute | no |
| Open marks kept in a temporary `open.json`, ended as `recovered` at the next start | yes |

**Why:** Alex's proposal. The log keeps only real starts and ends, about 40% smaller, and every span in it has an explicit end, so the reader needs no guessing rule. `recovered` keeps such ends apart in any analysis.

### Time in the log

| Option | Verdict |
|---|---|
| Local time with offset on every line | no |
| UTC on every line, zone named on the file line and when it changes | yes |

**Why:** Alex's question. UTC makes every duration a plain subtraction and removes the offset from each line. The zone is still kept once, because "Today" and the day files follow the person's local midnight, and "at what hour do I work" needs the zone the person was in, not the one the reader runs in.

### Line format

| Option | Verdict |
|---|---|
| Packed text, one-letter codes | no |
| Readable text, words | no |
| JSON Lines, flat objects, unknown keys ignored | yes |

**Why:** Alex asked for a format that extends well. JSON Lines takes a new key without breaking old readers, needs no escaping rules of its own for paths with spaces, and loads straight into jq, DuckDB and pandas. The size difference is tens of megabytes a year.

### How a mark names its conversation

| Option | Verdict |
|---|---|
| Task number for grouping, conversation id for pairing, Manager thread id for Manager | yes |
| Task number alone | no |
| A hidden task number for Manager threads | no |
| Conversation id, aliased per file | no |

**Why:** Alex's correction. The task number is short, stable and what the person already uses to name a task, so a slice reads without a lookup. The key is `task`, not `card`: the card is how the board draws a task, the number belongs to the task. Task numbers landed in `deb4b531`. They are given only to tasks: Manager threads and questions have none, and a number can repeat if the notes file is cleared by hand. So every mark also carries `session`, which pairs a start with its end, and Manager marks carry the thread's `manager` id, which stays while the thread's session changes. Alex chose the existing thread id over a hidden number for Manager threads: the task counter is the visible `T-` sequence, and a hidden number would leave gaps in it.

### Messages

| Option | Verdict |
|---|---|
| Record each message with how, by whom and where it can be found, no text | yes |
| Record typing time in Slack, Discord and Telegram | no |
| Store the message text | no |

**Why:** Telegram and the Slack Events API give no typing signal and Discord only a start, so channel typing time would be partial. Every channel gives a message id and its sender, and Manager keeps the thread and session, so a message can be counted, attributed to its sender and found in GeckIt Manager. Channels answer more people than Alex, so a message counts as his only by its `by`. The text stays in the channel and in the conversation; the log is plain local text and channel messages can hold secrets.

### Phone

| Option | Verdict |
|---|---|
| Record on the phone too, with the device type | yes |
| Desktop only | no |

**Why:** Alex asked to record the device type, which only matters if more than one kind of device records. Reversed from the first draft, which left the phone out. The phone records but shows no totals.

## 11. Reconciliation with requirements

| Requirement | Where covered |
|---|---|
| Track typing time | Sections 3, 4, 6 |
| Track card active time | Sections 3, 4, 6 |
| Events kept by day | Section 2 (day files), 8 (midnight) |
| Track AI working time | Sections 3, 4, 5, 10 |
| Messages from GeckIt, Slack, Discord and Telegram, linked to their sender and findable in Manager | Section 2 keys, 7 CLI messages, 10 Messages |
| Know how much time was spent | Sections 2, 7 |

**Dependencies:** task numbers (on `main` since `deb4b531`); the channel contract passing each message's sender and id to Manager (part of this feature, [specs/039-time-tracker](../../specs/039-time-tracker/spec.md)). Every task has one before its first mark, and a number is never reused.

**What the requirements lack:** whether the phone counts (decided yes, with device type), whether Manager conversations count as Open (decided yes, they are conversations), and retention (forever).
