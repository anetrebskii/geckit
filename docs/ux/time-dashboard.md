---
type: spec
status: approved
owner: Alex
created: 2026-12-11
---

# UX: Activity dashboard

Replaces the Activity dialog built in `a341c564` (`client/src/renderer/src/chat/TimeDashboard.tsx`) with an Activity page in the left panel. The log, its events and the status bar's data stay as [time-tracker.md](time-tracker.md) defines them; this document decides only what the person sees.

## 1. Why

The time tracker records the right things, but the Activity dialog shows them as an analyst's report: three tabs of tables with five columns each, a 7 or 30 day range, an end date field, rankings and message counts by channel. Opening it does not answer the two questions a person brings to it: "how did my day go" and "what did I get done this week". It also says nothing about finished tasks, which is the result the time was spent on. Alex judged the result unusable on 2026-12-11.

### Path to the result

- **Entry and result:** the person presses Activity in the left panel, under Quick chats (or the time item in the status bar) and, without another press, reads how long they spent in GeckIt today, how that split between reading and writing, which folders took it and how many tasks they finished, against the last 7 days.
- **Readiness:** nothing to set up. The tracker records from the first start; finished tasks come from the moves every task already keeps. A day with nothing recorded is an ordinary empty day, not an error.
- **Decisions and order:** one choice only, which of the last 7 days to look at. Today is chosen on opening.
- **Shape of the path:** one screen, no tabs. Everything on it is about the chosen day, except the finished-tasks chart, which is the week and also picks the day. The nearest alternative, tabs for days, folders and trend, is what made the current dialog hard: every answer sat behind a tab.
- **First launch and return:** on the first day the screen shows today's numbers as they grow, and earlier days as empty days. Leaving the page and coming back always shows today.

## 2. What is added

| Surface | What appears | When visible |
|---|---|---|
| Left panel (`places.ts`, `PlacePages.tsx`), first group | A new place, Activity, after Quick chats, with a chart icon. Shared by the desktop panel and the phone's home list | Always |
| Activity page, new; replaces the dialog | Day strip, time in GeckIt with its split, finished tasks with the week chart, folders | While Activity is the chosen place |
| Chat status bar, existing time item | "Today 3h 12m": time in GeckIt today, one number. Pressing it goes to the Activity page. The hover panel with four totals and the top-5 lists goes | Whenever the window shows the status bar and the service answered |
| Activity dialog | Removed | Never |

```mermaid
block-beta
  columns 1
  h["Activity (page title)"]
  d["Day strip: the last 7 days, today chosen"]
  t["Time in GeckIt: one number · bar split into Reading / Writing / Dictating"]
  r["Tasks finished: one number · 7 bars, one per day, chosen day marked"]
  f["Folders: one row per folder, longest first, bar and time"]
  style h fill:#e5e7eb,stroke:#9ca3af
  style d fill:#e5e7eb,stroke:#9ca3af
  style t fill:#dbeafe,stroke:#2563eb
  style r fill:#dcfce7,stroke:#16a34a
  style f fill:#e5e7eb,stroke:#9ca3af
```

Top to bottom in that order. Time and tasks sit side by side where the page is wide enough and stack where it is not, as on the phone. The page scrolls when the folders run past the window.

### What each number means

| On screen | Counted as |
|---|---|
| Time in GeckIt | Every second the person was reading, writing or dictating, on any device, counted once. Two devices at once or typing while a conversation is open are one second, not two |
| Reading | Seconds a conversation was open and focused while the person was not writing or dictating |
| Writing | Seconds inside a typing stretch, while not dictating |
| Dictating | Seconds of recording |
| Reading + Writing + Dictating | Always equals Time in GeckIt, so the split bar is exact |
| Tasks finished | Parent tasks, those started by no other task, that reached Done on that local day and are still Done or Archived. A task counts once, on the day it last reached Done. A deleted task no longer counts |
| A folder's time | Time in GeckIt spent on conversations in that folder, split the same way. Time with no folder (New task before its first message, the dictation capsule, Transcribe) is one last row, "No folder" |

## 3. States

| State | When it occurs | What the user sees | What to do |
|---|---|---|---|
| Loading | Activity chosen in the left panel or from the status bar, the service has not answered | The layout with blank numbers, no spinner for the first 300 ms | Nothing, passes by itself |
| Day shown | The service answered and the chosen day has time or finished tasks | All four blocks for the chosen day | Pick another day, open a folder, or go to another place |
| Empty day | The chosen day has no time and no finished tasks | Each block says it is empty (section 7) | Pick another day, or go to work |
| Failed | The service did not answer within 10 s or refused | "Couldn't load activity." and Try Again | Press Try Again |
| Folder open | A folder row was pressed | Its tasks under it, longest first, each with its time; a finished task marked Done | Press a task to open it, press the folder again to close it |
| Task over Activity | A task in an open folder was pressed | Its conversation over the page, Activity still behind it | Work in it, or close it to come back to Activity |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef going fill:#dbeafe,stroke:#2563eb,color:#111827
  classDef hands fill:#fee2e2,stroke:#dc2626,color:#111827
  classDef done fill:#dcfce7,stroke:#16a34a,color:#111827

  state "Loading" as loading
  state "Day shown" as shown
  state "Empty day" as empty
  state "Failed" as failed
  state "Folder open" as folder
  state "Task over Activity" as raised

  [*] --> loading: chose Activity
  loading --> shown: answered
  loading --> empty: answered, nothing
  loading --> failed: no answer
  failed --> loading: Try Again
  shown --> empty: picked empty day
  empty --> shown: picked busy day
  shown --> folder: pressed folder
  folder --> shown: pressed folder again
  shown --> [*]: another place
  empty --> [*]: another place
  failed --> [*]: another place
  folder --> raised: pressed a task
  raised --> folder: closed it

  class loading going
  class shown quiet
  class empty quiet
  class failed hands
  class folder quiet
  class raised quiet
```

| From | Event | To | What the user sees |
|---|---|---|---|
| (another place) | Pressed Activity in the left panel, or the status bar time item | Loading | The Activity page, Activity marked in the panel, today chosen in the day strip |
| Loading | The service answered with time or tasks for today | Day shown | The numbers fill in place |
| Loading | The service answered with nothing for today | Empty day | The empty wording of each block |
| Loading | 10 s passed without an answer, or the service refused | Failed | "Couldn't load activity." and Try Again |
| Failed | Pressed Try Again | Loading | The blank layout again |
| Day shown / Empty day | Pressed a day in the strip, or a bar in the tasks chart, or Left / Right arrow in the strip | Day shown or Empty day | Every block changes to that day at once; the week chart stays and marks the day |
| Day shown | Pressed a folder row | Folder open | Its tasks appear under it; other folders stay where they are |
| Folder open | Pressed the same folder | Day shown | Its tasks fold away |
| Folder open | Pressed a task | Task over Activity | The task's conversation opens over the Activity page, as a conversation from Manager or Quick chats does; the window stays on Activity |
| Task over Activity | Closed the conversation | Folder open | Activity as it was, the folder still open |
| Day shown, today chosen | A mark started or ended, by itself, without the user | Day shown | Today's numbers update in place, at most once a minute |
| Any | Pressed another place in the left panel | (another place) | That place; coming back to Activity starts again from today with folders folded |
| Any, today chosen | Local midnight passed, by itself | Same state | The strip moves one day; the chosen day stays the date it was |

## 5. What stays silent

| State | Why not shown |
|---|---|
| AI time | The dashboard is about the person's time; AI time adds up per conversation and can exceed the day, which reads as wrong next to personal totals. It stays in `geckit time` |
| Child tasks finished | Most are split off by Manager or another task; counting them would reward splitting, not finishing |
| Messages and channels | Not one of the questions people bring here; `geckit time --messages` has them |
| Stretches skipped after a crash | The person cannot act on them; `geckit time` reports the count |
| Today's numbers changing while another day is chosen | The person is reading a past day; it updates when they come back to today |
| Device split | One person, one total; the split is in `geckit time` |

## 6. Thresholds and time

```mermaid
flowchart LR
  A["0 to 300 ms<br/>blank layout"] --> B["300 ms to 10 s<br/>blank layout, numbers shimmer"] --> C["10 s<br/>Couldn't load activity"]
  style A fill:#e5e7eb,stroke:#9ca3af,color:#111827
  style B fill:#fef3c7,stroke:#d97706,color:#111827
  style C fill:#fee2e2,stroke:#dc2626,color:#111827
```

| Number | Value | Why |
|---|---|---|
| Days in the strip and the chart | 7, ending today | Alex: "not more". A week is the span a person remembers and compares; 30 bars turn into noise |
| Folders shown | All, longest first | A page scrolls, so nothing needs hiding; most days touch only a few folders |
| Tasks shown in an open folder | All | A folder rarely has more than a handful a day, and the list is under the folder pressed |
| Refresh while open on today | At most once a minute | Matches the status bar and the minute tick of the log; faster moves numbers while they are read |
| Shortest time shown | Under a minute shows "<1m" | Seconds are precision nobody acts on |
| Loading before shimmer | 300 ms | A local answer usually comes sooner; a shimmer that flashes is a surprise |
| Failure after | 10 s | The service is local; 10 s without an answer means it is not coming |

## 7. Wording

| State | Text |
|---|---|
| Left panel item and page title | "Activity" |
| Status bar item | "Today 3h 12m" (accessible name: "Today, 3 hours 12 minutes in GeckIt. Show Activity") |
| Day strip, today | "Today" |
| Day strip, other days | Short weekday and date, "Mon 7" |
| Time block heading | "Time in GeckIt" |
| Split labels | "Reading", "Writing", "Dictating" |
| Time block, empty day | "Nothing recorded this day." |
| Time block, empty today | "Nothing recorded yet today. Open a conversation to start." |
| Tasks block heading | "Tasks finished" |
| Tasks block, none | "No tasks finished this day." |
| Tasks chart, bar label | "Mon 7, 3 tasks finished" |
| Folders heading | "Folders" |
| Folders, empty day | "No folder time this day." |
| Folder with no path | "No folder" |
| Finished task in a folder | "Done" |
| Failed | "Couldn't load activity." |
| Failed button | "Try Again" |

## 8. Edge cases

- **Empty:** first start or a day off: every block shows its empty wording; the week chart shows zero bars, so the empty day reads as a day, not as a fault.
- **Everything at once:** fifteen folders: all fifteen are listed and the page scrolls. A folder name longer than its row is cut at the end and shown whole on hover; two folders with the same name show their parent folder after the name.
- **Connection lost:** the page reads the service; while it is out the page shows Failed. A remote client reading another computer's service shows that computer's activity, the same way.
- **Repeat:** pressing Activity or the status bar item while Activity is shown does nothing. Pressing a day already chosen does nothing.
- **Stale copy:** the page never shows numbers from an earlier visit; it loads each time Activity is chosen.
- **Phone:** the same page in the phone's home list, under Quick chats; the blocks stack in one column, and Back returns home.
- **Task reopened:** a task moved from Done back to In progress no longer counts on the day it was Done; done again later, it counts on the new day.
- **Task deleted after it was finished:** it no longer counts; the count reads the tasks on the board.
- **Midnight while open:** see the transitions table; a stretch running across midnight is split by the log itself.
- **Time zone change:** days follow the zone each day file was written in, as the log defines.

## 9. What is deliberately absent

| Not done | Why |
|---|---|
| 30 days, an end date field, earlier weeks | Alex: 7 days, not more. Older days remain in `geckit time <date>` |
| Tabs (By day, By project, Trend) | Every answer sat behind a tab; one screen answers everything at once |
| Tables with a column per activity | Five columns of durations is a spreadsheet; the split bar shows the same in one glance |
| AI time | See section 5 |
| Rankings "Open longest" and "AI worked longest on" | The folders list with its tasks answers "where did my time go" |
| Messages by channel | See section 5 |
| Goals, streaks, scores | Nobody asked; they turn a record into a judgement |
| An export button | `geckit time --spans` is the export |
| A dialog over Chat | Replaced by the page; see the fork "Where Activity lives" |
| A keyboard shortcut for Activity | Looked at a few times a day; the number shortcuts stay for the places worked in |

## 10. Forks

### What "time in GeckIt" adds up

| Option | Verdict |
|---|---|
| Open + Typing + Dictation added together | no |
| Each second counted once, split by dictating, then writing, then reading | yes |

**Why:** the parts must add up to the total, or the split bar lies. Typing always happens inside an open conversation, so adding them counts the same minute twice.

### Which tasks "resolved" counts

| Option | Verdict |
|---|---|
| Every task that reached Done | no |
| Parent tasks only, started by no other task | yes |
| Tasks that have children | no |

**Why:** Alex asked for parent tasks. A parent task is what the person asked for; its children are how the work was split. The chart uses the same rule, so the chosen day's number and its bar always agree.

### When a task counts as finished

| Option | Verdict |
|---|---|
| Each move into Done | no |
| The last move into Done, if it is still Done or Archived | yes |

**Why:** a task bounced Done, In progress, Done should count once, and not on a day it was later reopened from.

### The status bar item

| Option | Verdict |
|---|---|
| Keep four totals and the hover panel | no |
| One number, "Today 3h 12m", opening Activity | yes |

**Why:** four durations in a status bar are read as noise; the hover panel duplicated the dashboard. One number says the day at a glance and the press goes to the Activity page.

### Where Activity lives

| Option | Verdict |
|---|---|
| A dialog over Chat, opened from the status bar | no |
| A place in the left panel, after Quick chats | yes |
| A place in the Workspace group | no |
| A place at the bottom, beside Settings | no |

**Why:** reversed on 2026-12-11 at Alex's request ("on the left panel, like statistics"). A place is found where every other part of GeckIt is found, keeps the status bar small, and gives the dashboard a full page. It sits in the first group because it reports on the work done in Tasks, Manager and Quick chats; Workspace holds things set up once, and the bottom holds Settings. The place list is shared with the phone, so the phone gets Activity in the same position.

## 11. Reconciliation with requirements

| Requirement | Where covered |
|---|---|
| Time per folder | Sections 2, 3 (Folder open) |
| Time on GeckIt | Section 2, fork "What time in GeckIt adds up" |
| Time reading chats | Section 2 (Reading) |
| Time writing and dictating | Section 2 (Writing, Dictating) |
| Parent tasks resolved per day | Section 2, forks on tasks |
| 7-day trend of finished tasks, not more | Sections 2, 6 |
| FR-015, status bar | Changed: one number instead of four, fork "The status bar item" |
| Apple UX 1 direct manipulation | Days are picked on the strip or the chart bar itself; folders open in place; no dialog |
| Apple UX 2 immediate feedback | Picking a day changes every block at once from data already loaded |
| Apple UX 3 forgiveness | Not applicable: nothing on the screen changes or deletes data |
| Apple UX 4 visible next step | Empty today says how to start; Failed offers Try Again |
| Apple UX 5 no surprises | Today refreshes at most once a minute; other days never change while read |
| Apple UX 6 ask late, ask once | Not applicable: no permission or setup |
| Apple UX 7 quiet notifications | Not applicable: the dashboard sends no notice |
| Apple UX 8 plain wording | Section 7: Reading, Writing, Dictating, Tasks finished; no "spans" or "marks" |

**What the requirements lack:**

- `specs/039-time-tracker/spec.md` has no requirement for a dashboard, finished tasks or per-folder totals; FR-015 describes the status bar this document replaces.
- The activity answer (`time:activity`) must add, per day: time in GeckIt with its three parts computed as one-second-once, per-folder totals in the same split, and the count of parent tasks finished from task moves. Today it returns the four kinds added up.
- A new place id `activity` in the shared place list, so the desktop panel and the phone home both show it.
- `docs/ux/time-tracker.md` lists "a history screen or charts" as absent; it should point here once this is approved.
