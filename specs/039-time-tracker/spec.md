# Feature Specification: Time tracker

**Feature Branch**: `039-time-tracker`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "Track overall time of typing and card active, keep it as a time tracker with events kept by day, so I know how much time I spent. Also track how much time the AI was working. Events are start and end marks appended to a log, durations calculated when read, in a compact and extensible format; open marks survive a sudden quit; times in UTC; each mark names the task number and the device type. Messages sent to tasks and Manager from GeckIt, Slack, Discord and Telegram are recorded too, each findable in GeckIt Manager and linked to the person who sent it in that channel."

The behaviour, states and exact wording are decided in [docs/ux/time-tracker.md](../../docs/ux/time-tracker.md); the stored events are listed in [docs/time-tracker-events.md](../../docs/time-tracker-events.md). Where this spec and those documents disagree, the documents are corrected first (constitution IV).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See today's time at a glance (Priority: P1)

While working in GeckIt, the person looks at the bottom of the Chat window and sees how long they have typed, dictated, had task conversations open, and how long the AI has worked today. Hovering shows the tasks that took the most of each.

**Why this priority**: knowing "how much time did I spend" is the request itself; the status bar answers it without any action.

**Independent Test**: on a fresh day, open a task, type for a minute, dictate for a minute, send a message so the AI works, then check that the four totals and the tooltip lists reflect it within a minute.

**Acceptance Scenarios**:

1. **Given** nothing was recorded today, **When** the Chat window opens, **Then** the status bar shows "Today" with "Typing 0m", "Dictation 0m", "Open 0m" and "AI 0m".
2. **Given** a task conversation is shown in the focused Chat window, **When** 3 minutes pass with the person using the computer, **Then** Open has grown by 3 minutes at the next refresh.
3. **Given** the person types in a composer with pauses under 30 s, **When** they stop for 30 s, **Then** one typing stretch is recorded ending 2 s after the last key.
4. **Given** the AI works on two tasks at once for 10 minutes, **Then** AI grows by 20 minutes and the tooltip says AI time adds up each conversation.
5. **Given** the computer has had no input for 5 minutes, **Then** Open stops growing and the stretch ends at the last input.
6. **Given** local midnight passes, **Then** the totals start again from the minutes after midnight.

---

### User Story 2 - Read any day or range from the command line (Priority: P1)

The person runs `geckit time`, `geckit time yesterday` or `geckit time 2026-12-01 --to 2026-12-03` and gets the totals, the split by device, the per-task breakdown and the message counts by source. `--spans` prints every calculated span and message as CSV for any other slice.

**Why this priority**: the status bar shows only today; history and slicing are the reason to keep events at all.

**Independent Test**: with two days of recorded events, run each form of the command and compare totals with a hand count of the day files.

**Acceptance Scenarios**:

1. **Given** a day with events, **When** the person runs `geckit time <date>`, **Then** it prints the day header, the four totals, the device split when more than one device recorded, and one line per task with open, AI and typing time and message count.
2. **Given** a day with no events, **Then** it prints "Nothing recorded on <date>."
3. **Given** an unreadable date, **Then** it prints "Give a date as YYYY-MM-DD, or today, yesterday."
4. **Given** `--spans`, **Then** each span and message is one CSV row with its kind, conversation, task, Manager thread, device, folder, start, end, seconds and keys, and messages add source, sender and links.
5. **Given** a start with no end that is not still open, **Then** the totals skip it and the output says how many were skipped.

---

### User Story 3 - Time survives a sudden quit (Priority: P1)

GeckIt is force-quit, crashes or the computer loses power while a conversation is open or the AI is working. At the next start the open stretches are closed at the last minute they were known to be open, marked as recovered.

**Why this priority**: without it a crash leaves stretches with no end, and every total after it is wrong.

**Independent Test**: open a task, wait two minutes, kill the service process, start it again, and check that the day file has an `open` end with `recovered` within a minute of the kill.

**Acceptance Scenarios**:

1. **Given** marks are open, **When** the service is killed and started again, **Then** each open mark gets an end at its last `seen` minute with `recovered`.
2. **Given** only the desktop app is killed while the service keeps running, **Then** the service ends that desktop's marks when its link closes.
3. **Given** the phone app is killed, **Then** the phone ends its own marks at its next start and sends them with its held events.

---

### User Story 4 - Phone time with the device named (Priority: P2)

The person reads, types and dictates in GeckIt on the phone. Those stretches are recorded with the phone's device type, are delivered even if the link was down, and appear in `geckit time` split by device.

**Why this priority**: part of the person's time happens on the phone; without the device type desktop and phone time cannot be told apart.

**Independent Test**: open a task on the phone for two minutes with the link cut halfway, restore the link, and check the day file has the open stretch with `device` `iphone` or `android`.

**Acceptance Scenarios**:

1. **Given** the phone shows a task conversation in the foreground, **Then** an open stretch with the phone's device type is recorded.
2. **Given** the link is down, **When** the person types on the phone, **Then** the events are held on the phone and appended when the link returns, with their original times.
3. **Given** the same task is open on the computer and the phone, **Then** two stretches are recorded, one per device.

---

### User Story 5 - Every message counted and traceable (Priority: P2)

Every message to a task or to Manager is recorded with how it was sent (GeckIt composer, Slack, Discord, Telegram, an agent's CLI call, a scheduled run), who sent it in that channel, and where to find it in GeckIt. The person sees message counts by source in `geckit time` and can open the message from `--spans`.

**Why this priority**: steering the AI is part of the person's work, and channels answer other people too, so messages must be attributable before they are counted as the person's.

**Independent Test**: send one message from the composer, one from Slack and one from Telegram to Manager, then check three `message` events, each with `source`, `via`, `by`, `manager` and `session`, and that each `by` is the channel's own user id.

**Acceptance Scenarios**:

1. **Given** a Slack user sends a message to Manager, **Then** the event has `via` `slack`, `by` the Slack user id, `name` the display name, the Slack channel, thread and message id, the Manager thread and the session that took it, and `chars`, and no text.
2. **Given** Slack delivers the same message twice, **Then** only one event is counted.
3. **Given** a scheduled run sends Manager a message, **Then** the event has `source` `event` and no `by`, and it is not counted as the person's.
4. **Given** a message to Manager, **When** the person uses its `manager`, `session` and `at`, **Then** they can find the message in that Manager thread's conversation.

---

### Edge Cases

- Typing in an open conversation counts as both Typing and Open; totals are never summed into one figure.
- Only the focused window counts Open; a separate conversation window counts while it is focused.
- A conversation waiting for a slot or for a permission answer does not count as AI time.
- A turn reattached after a service restart starts a new AI stretch; the gap is not counted.
- A change of time zone appends a `zone` line; a daylight saving change does not change any duration.
- A deleted or hidden task keeps its time; the CLI shows its number and folder.
- A Manager thread whose history is cleared loses its conversation; its message events stay and still count.
- A channel library that does not pass a sender produces message events without `by`.
- A failed write to the day file is reported through the existing error report and does not interrupt work.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The service MUST append time events to one JSON Lines file per local day in `time/` under its data folder, and MUST never rewrite or remove a line.
- **FR-002**: Each event MUST be a start or end mark (`open`, `typing`, `dictation`, `ai`) or a single event (`message`, `file`, `zone`), with times in UTC; durations MUST be calculated only when read.
- **FR-003**: Marks MUST name the conversation by its id (`session`), a task's marks MUST add its task number (`task`), a Manager thread's marks MUST add the thread id (`manager`), and the person's own marks MUST add the device type (`mac`, `windows`, `linux`, `iphone`, `android`). A start MUST pair with the next end of the same kind, conversation and device.
- **FR-003a**: Totals MUST group a task's time by its task number, a Manager thread's time by its thread id across changes of its session, and a question's time by its conversation id. The Manager thread id MUST NOT be shown.
- **FR-004**: The service MUST keep marks that are open in `time/open.json`, refreshed when a mark starts or ends and once a minute while any is open, and MUST end every mark left there at its last `seen` time with `recovered` at its next start.
- **FR-005**: The service MUST end a desktop client's open marks when that client's link closes; it MUST NOT end a phone's marks on link loss.
- **FR-006**: An open stretch MUST start when a task conversation is shown in a focused window while the computer is in use, and end on blur, another conversation, the board, 5 minutes without input, lock, sleep or quit.
- **FR-007**: A typing stretch MUST start at the first key that changes a composer's text and end 2 s after the last such key once 30 s pass without one; its end MUST carry the count of such keys, a paste counting as one, and never the text.
- **FR-008**: A dictation stretch MUST cover recording in the capsule, the Transcribe tab and the composer microphone, on desktop and phone.
- **FR-009**: An AI stretch MUST cover each turn the AI runs in a task or Manager conversation, from start to answer, stop, failure or stop on a permission card or question, whatever started the turn; waiting for a slot MUST NOT count.
- **FR-010**: A stretch open at local midnight MUST be ended in the old day's file and started in the new day's file at that moment.
- **FR-011**: The phone MUST record its own open, typing and dictation marks, hold them while its link is down, and send them with their original times when it returns.
- **FR-012**: Every message to a task or Manager MUST produce one `message` event with `source`, `via`, the channel's chat, thread and message id where they exist, the Manager thread and session that took it, the task number, `chars`, and never the text.
- **FR-013**: Channels MUST pass the sender's own user id and display name with each message to Manager, and the message's own id; the `message` event MUST carry them as `by` and `name`. Messages from GeckIt's own composer MUST carry `by` `you`.
- **FR-014**: A repeated message with the same `via`, chat and id MUST be recorded once.
- **FR-015**: The Chat window MUST show today's Typing, Dictation, Open and AI totals in its status bar, refreshed each minute, with a tooltip listing the 5 tasks open longest and the 5 the AI worked on longest.
- **FR-016**: `geckit time` MUST print totals for a day or a range with device split, per-task breakdown and message counts by `via`, MUST say how many unended starts it skipped, and `--spans` MUST print every span and message as CSV.
- **FR-017**: Readers MUST ignore unknown kinds and keys, and MUST refuse a file whose format version they do not know.
- **FR-018**: Nothing in `time/` MUST be sent off the computer.

### Key Entities

- **Day log**: one file per local date; a first line with the format version, date and time zone, then events in append order.
- **Mark**: a start or end of one kind for one conversation on one device (AI marks have no device); a pair makes a stretch. It names the task by number, or the Manager thread by id, for grouping.
- **Message event**: one message to a task or Manager, with how it was sent, by whom, and where it can be found.
- **Open state**: the marks open right now with their start and last seen time, used to recover after a sudden quit.
- **Sender**: the channel's own id and display name of the person who sent a message; `you` for GeckIt's composer.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A minute of open, typing, dictation or AI time shows in the status bar within 1 minute of happening.
- **SC-002**: After a forced quit, the totals lose at most 1 minute per open stretch.
- **SC-003**: `geckit time` totals for a day equal the sums of its spans in `--spans` exactly.
- **SC-004**: Every message to Manager from Slack, Discord or Telegram in the test scenario carries the sender's channel user id.
- **SC-005**: A busy day's log stays under 100 KB.
- **SC-006**: Recording adds no visible delay to typing or opening a conversation.

## Assumptions

- Task numbers are on `main` (`deb4b531`). Only tasks have one: Manager threads and questions do not, and a number can repeat if the notes file is cleared by hand, so the conversation id, not the number, identifies a stretch.
- Manager threads keep their own stable id; no number is added for them.
- AI time is summed per conversation, so it can exceed the hours in a day.
- There is no Settings switch; everything stays on the computer.
- Manager conversations count toward Open and AI like task conversations.
- Messages from `cli`, `event` and `operator` sources are recorded but are not counted as the person's.
- Which channel ids are the person's own is decided later; until then channel messages are attributed to their sender, not to "you".
- Channel libraries outside GeckIt adopt the sender field when they update; older ones produce message events without `by`.
- Retention is forever.
