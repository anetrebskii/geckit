---
type: spec
status: draft
owner: Alex
created: 2026-11-27
---

# UX: Task numbers, and tasks that start after others

## 1. Why

A card has no name a person can say or type. Alex refers to tasks by title ("the login one"), the Manager by a UUID, and neither works in Slack, in a message to the Manager or in another task's prompt. Work that has an order (fix the API, then the client, then the tests) is started by hand, one card after another, so Alex has to watch the board for the moment the first is done. Each card gets a short number, and a card can be told to start after other cards, so the order is written once and GeckIt keeps it.

### Path to the result

- **Entry and result:** the board, a card's menu and New task. The result is a card that starts by itself once the cards it waits for are Done, and a number that opens the card wherever it is written.
- **Readiness:** nothing to set up. Every card has a number from the first start with this build. A link is ready when it is saved; there is no check against anything outside GeckIt.
- **Decisions and order:** the person picks which cards this one starts after. Nothing else is asked: the start is the existing rule of the queue (`conversation-queue.md`).
- **Shape:** one menu item and one picker, the same picker in New task. Not a dialog: the link is one choice, made on the card itself.
- **First use and return:** the picker shows what is linked with ticks; unticking removes a link. A link that no longer holds anything goes away by itself.

## 2. What is added

| Surface | What appears | When seen |
|---|---|---|
| Card, existing (`Board.tsx`) | The number before the title, quiet: `T-142` | Always |
| Card, existing | A line under the project: "Blocked by T-140 Fix login" | While it waits for a card not yet Done |
| Card, existing | A line under the project: "Blocks T-142 Write tests" | While another card waits for this one |
| Card, existing | "Waiting for T-140" in the state line, where "Waiting for a slot" stands | While a message of its own is held by a link |
| Conversation head, existing | No "Children N" button and no "‹ parent title" way back: the parent, the children and how each stands are in the Details panel | Always |
| Card menu, existing | "Copy number" | One card picked, not Manager, not a question |
| Details panel, existing | "Related" under Tags (not "Links", which the head already uses for the web links said in a conversation): a group per kind and way ("Parent", "Child", "Blocked by", "Blocks"), its word on a line of its own above its rows so a title has the panel's whole width, each linked task as the icon of how it stands (the Mark as icons for To do, Blocked, Done and Archived, a half circle for in progress, the spinner while working; the words in its tooltip) and its title, which opens it, with its number only in the tooltip, and at its end, when the linked task has a checklist, Done or not, its count "2/5", green with a tick once every item passed, (the board card's line in the tooltip; "Approve 2/5" in orange while an item waits for approval); a right-click on a row (or the context-menu key) opens a menu with "Remove link"; "Add related" opens a menu of "Parent...", "Child...", "Blocked by...", "Blocks...", each opening the picker. A link into the task ("Child", "Blocks") is kept on the other task, so adding or removing it changes that task. A refusal from GeckIt is said under the section | A task with a number, not Manager, not a question |
| Phone conversation drawer, existing (`PhoneInfo.tsx`) | "Related" in place of the Parent row and the Children list: a row per link with the icon of how the task stands, its title and the kind of link under it ("Child", "Blocks"); a tap opens the task, a swipe left removes the link (Delete, or a full swipe); "Add related" opens the same menu and picker as sheets; the note "Tap a task to open it. Swipe left to remove a link." The phone header under the title names no parent and no children: every link is in the drawer | A task with a number, not Manager, not a question; a conversation without a number keeps the Parent row and Children list |
| Link picker, new | A search field and the cards the kind may link to (To do and In progress for "Blocked by" and "Blocks", every numbered card otherwise), drawn as the board search draws its rows: number, title with the typed words in bold and when it was last used, then its column, folder and last line, so tasks of one name tell apart; ranked as that search ranks (the number typed, then how closely the title answers, then the last used), 50 at most, those that would make a loop last; opens under the button, over it only where it fits there whole, and otherwise held to the larger room with its rows scrolling, never over the window's head; ticked at the end when linked; one that would make a loop is disabled with why ("T-4 already waits for this one"); "Parent" takes one, the one picked replacing the one before | From "Add related" in the Details panel, the composer note of a task whose link was deleted, or New task |
| New task, existing (`NewTask.tsx`) | A "Blocked by" button beside Tags | When the task is not a question |
| Composer, existing | Over the field: "Waits for T-140 Fix login. It goes when that is Done." with "Don't wait"; Send reads "Queue" | In a card with an open link |
| Conversation head, existing | The number before the title | Always |
| Transcript, existing | `T-142` written by anyone becomes a link to that card | When the number belongs to a card on this computer |
| Board search, existing | `T-142` or `t142` finds that card | Always |
| Phone board and conversation, existing | The number, the After line, "Waiting for T-140"; "Blocked by" in the row's sheet | As on the desktop |
| CLI (`geckit sessions`) and Manager, existing | A number accepted wherever an id is; `sessions after --id T-142 --on T-140,T-141`, and `--on none` to take every link off | Always |
| `geckit start` request card, existing | Under a task: "Blocked by T-140 Fix login", or "Blocked by 1 Fix the API" for an earlier task of the same request; with that one unticked, ". Not waiting for 1: unticked" | When the command sent a link field, a line per kind (`after` today) |

```mermaid
block-beta
  columns 3
  h1["Waits, not started (To do)"] h2["Waits, has a message (In progress)"] h3["The card it waits for"]
  t1["T-142  Write tests"] t2["T-143  Ship client"] t3["T-140  Fix login"]
  p1["geckit"] p2["geckit"] p3["geckit"]
  a1["Blocked by T-140 Fix login"] a2["Blocked by T-140 Fix login"] a3["Blocks T-142 Write tests and 1 more"]
  s1[" "] s2["Waiting for T-140 · 1 queued"] s3["Claude is working"]
  style a1 fill:#e5e7eb,stroke:#9ca3af
  style a2 fill:#fef3c7,stroke:#d97706
  style s2 fill:#fef3c7,stroke:#d97706
  style a3 fill:#e5e7eb,stroke:#9ca3af
  style s3 fill:#dbeafe,stroke:#2563eb
```

The number sits where the eye starts reading the card and stays quieter than the title. The After line takes the place of the From line's style: it names the other card and opens it. The state line says why nothing runs.

## 3. States

| State | When it happens | What the person sees | What to do |
|---|---|---|---|
| Numbered | Always | `T-142` before the title | Nothing; copy it when needed |
| Not linked | No open link | Nothing new | Nothing |
| Planned after | In To do, with an open link | "Blocked by T-140 Fix login" | Nothing; it starts when T-140 is Done |
| Waiting for a card | Has a message held by an open link | "Blocked by T-140 Fix login", state "Waiting for T-140", Send reads "Queue" | Wait, or "Don't wait" |
| Released | Every card it waits for reached Done | The After line goes; then the queue rule: it starts, or "Waiting for a slot" | Nothing |
| Waits for a deleted card | A card it waits for was deleted while it waited | "Blocked by a deleted task", in the needs-you tone; the card rises to Needs you | "Don't wait", or pick another in Blocked by |
| Then | Another card waits for this one | "Blocks T-142 Write tests" | Nothing; open it to see |

## 4. Transitions

```mermaid
stateDiagram-v2
  direction LR
  classDef quiet fill:#e5e7eb,stroke:#9ca3af,color:#111827
  classDef going fill:#dbeafe,stroke:#2563eb,color:#111827
  classDef wait fill:#fef3c7,stroke:#d97706,color:#111827
  classDef hands fill:#fee2e2,stroke:#dc2626,color:#111827
  classDef done fill:#dcfce7,stroke:#16a34a,color:#111827

  state "Not linked" as free
  state "Planned after" as planned
  state "Waiting for a card" as waiting
  state "Waits for a deleted card" as orphan
  state "Released" as released

  [*] --> free
  free --> planned: picked, To do
  free --> waiting: picked, message held
  planned --> waiting: Send pressed
  planned --> released: all Done
  waiting --> released: all Done
  planned --> orphan: card deleted
  waiting --> orphan: card deleted
  orphan --> released: Don't wait
  orphan --> waiting: picked another
  waiting --> free: Don't wait
  planned --> free: unticked
  waiting --> free: unticked
  released --> free: by itself

  class free quiet
  class planned quiet
  class waiting wait
  class orphan hands
  class released going
```

| From | Event | To | What the person sees |
|---|---|---|---|
| Not linked | Ticked a card in Blocked by, card in To do | Planned after | "Blocked by T-140 Fix login" on this card, "Blocks T-142 ..." on T-140 |
| Not linked | Ticked a card in Blocked by, card in In progress with queued messages | Waiting for a card | The After line; the state line changes from its own to "Waiting for T-140" |
| Not linked | New task with Blocked by, pressed Start | Waiting for a card | A new card in In progress, "Waiting for T-140"; its first message queued |
| Not linked | New task with Blocked by, pressed Plan | Planned after | A new card in To do with the After line |
| Planned after | Pressed Send in it | Waiting for a card | Send reads "Queue"; the message is queued, the card moves to In progress |
| Planned after, Waiting for a card | The last card it waits for reached Done (by itself or by hand) | Released | By itself, without the person: the After and Then lines go. A To do card with a written first message moves to In progress and goes through the queue rule; one with no message stays in To do |
| Planned after, Waiting for a card | Another card it waits for reached Done, one still open | Same | The After line names the next open card |
| Planned after, Waiting for a card | A card it waits for was deleted | Waits for a deleted card | "Blocked by a deleted task"; the card rises to Needs you. Nothing starts |
| Waits for a deleted card | Pressed "Don't wait" | Released | The line goes; a held message goes through the queue rule |
| Waits for a deleted card | Picked another card in Blocked by | Waiting for a card | The After line names the new card |
| Waiting for a card | Pressed "Don't wait" over the composer | Not linked | Every link of this card is removed and its held messages go through the queue rule. Undo in the composer note for 5 s: "Not waiting for T-140. Undo"; the messages go only after it ends |
| Planned after, Waiting for a card | Unticked the last linked card in Blocked by | Not linked | The lines go at once; held messages go through the queue rule |
| Released | By itself | Not linked | Nothing |
| Any | Moved a Done card back to In progress | Same | Nothing: a link that was released stays released |
| Any | Pressed the number on a card | Same | `T-142` is copied; the number reads "Copied" for 1.5 s |
| Any | Pressed `T-140` in an After line, a Then line or the transcript | Same | That card opens, as From does |

## 5. What stays silent

| State | Why it is not shown |
|---|---|
| A number given | It is just there; nobody needs to know when it was given |
| A link released | The work starting is the news; the card moving and the working state say it |
| A Then line on a Done card | Done cards no longer hold anything |
| An After line on a Done card | Released before it was Done, or removed |
| Links whose cards are on another paired GeckIt | Not possible to make; the picker lists only this computer's cards, hosts over SSH included |
| A notification when a waiting card starts | The person started nothing; the queue already notifies only on what needs them |

## 6. Thresholds and time

| Number | Value | Why |
|---|---|---|
| "Copied" on the number | 1.5 s | Long enough to read one word after a click, short enough that the number is back before the next look |
| Undo for "Don't wait" | 5 s, until the next send | The service holds the task's messages for these 5 s, so pressing Undo sends nothing; longer would delay every "Don't wait" for no gain |
| Cards named on an After or Then line | 1, then "and N more" | A card is about 280 px wide; two titles do not fit on one line, the tooltip lists all |
| Number width | No zero padding: `T-7`, `T-1420` | Padding implies a maximum that does not exist |
| Picker list | To do and In progress, newest first; Done hidden | A Done card would release at once; linking to it does nothing |

## 7. Wording

| State | Text |
|---|---|
| Number | "T-142" |
| Number pressed | "Copied" |
| Number tooltip | "Copy T-142" |
| After line, one | "Blocked by T-140 Fix login" |
| After line, several | "Blocked by T-140 Fix login and 1 more" |
| Then line | "Blocks T-142 Write tests" / "Blocks T-142 Write tests and 2 more" |
| Waiting for a card | "Waiting for T-140" |
| Composer note | "Waits for T-140 Fix login. It goes when that is Done." |
| Composer note, several | "Waits for T-140 Fix login and 1 more. It goes when they are Done." |
| Composer action | "Don't wait" |
| After Don't wait | "Not waiting for T-140. Undo" |
| Waits for a deleted card | "Blocked by a deleted task" |
| Composer note, deleted | "T-140 was deleted. Nothing starts until you decide." with "Don't wait" and "Blocked by..." |
| Card menu | "Copy number" |
| Details panel | "Related", the kind and way words, "A deleted task", "Add related", "Remove link", "Approve" |
| Picker title | "Blocked by" |
| Picker search | "Find a task" |
| Picker row that would loop | disabled, says "T-140 already waits for this one" |
| Picker, nothing to pick | "No tasks in To do or In progress." |
| New task button | "Blocked by" with no link, "Blocked by T-140" with one, "Blocked by 2 tasks" with more |
| CLI refusing a loop | "T-140 already waits for T-142." |

## 8. Edge cases

- **Empty:** the picker with no other card in To do or In progress shows its one line; the search narrows to "No task matches."
- **Everything at once:** a card waits for three; the After line names the first open one by board order and "and 2 more". Two cards both Done in the same second release it once.
- **Loop:** A after B after A is refused in the picker (row disabled) and in the CLI. A card cannot be picked for itself.
- **Connection lost:** a card on a host not connected keeps its links; its Done arrives when the host is read again, and the waiting card is released then.
- **Repeat:** ticking a linked card again unticks it. Pressing "Don't wait" twice removes once.
- **Stale copy:** a phone or remote client showing an old list may press Blocked by on a card already Done; the service answers with the current list, and the row is not offered.
- **Typed number of another computer:** `T-142` that is not a card here stays plain text.
- **Hidden card:** a hidden card keeps its links and number; the After line still names it.
- **Card started in a terminal:** gets its number when it first appears on the board.

## 9. What is deliberately absent

| Not done | Why |
|---|---|
| `#142` | The card already shows GitHub issues as `#3914` (`card-work-links.md`); two meanings of `#` on one card |
| Per-project keys (`GEC-42`) | Projects are folders with no short name; a naming step for every project |
| "Blocked by" / "Blocks" | "Blocked" is already a status tag with another meaning (`board-columns.md`) |
| Dependency graph view | Chains here are two or three cards; the lines say it on the card |
| Links between computers | Each paired GeckIt has its own numbers; one link would need both online |
| Starting when the other card's goal holds, not Done | The person decides what is finished (`board-columns.md`) |
| A notification when a card starts | Nothing for the person to act on |

## 10. Forks

### Number format

| Option | Verdict |
|---|---|
| `#142` | no |
| `T-142` | yes |
| `GEC-42` per project | no |

**Why:** `#` is taken by GitHub issues on the same card. `T` reads as task and cannot be mistaken for a work link. The CLI and search also take `t142` and `142`.

### Wording of the relation

| Option | Verdict |
|---|---|
| Blocked by / Blocks | no |
| Depends on | no |
| After / Then | yes |

**Why:** "Blocked" is an existing status. After and Then say the order in the person's words and fit on a card.

### Does a planned card start by itself

| Option | Verdict |
|---|---|
| Yes, when every card it waits for is Done and it has a written message | yes |
| No, the link only shows | no |

**Why:** a link that only shows is a tag. The point is that Alex does not watch the board for the moment.

### "Send" in a waiting card

| Option | Verdict |
|---|---|
| Queues; "Don't wait" removes the links | yes |
| Sends this message, links stay | no |

**Why:** with links kept, the next message would wait again with no visible cause.

### A card it waits for is deleted

| Option | Verdict |
|---|---|
| Hold, ask the person | yes |
| Treat as Done and start | no |

**Why:** a deleted card was abandoned, not finished; starting work that assumed it would surprise.

### Where the number comes from

| Option | Verdict |
|---|---|
| One counter in the service | yes |
| Each client numbers what it sees | no |

**Why:** the desktop, phone and CLI must agree, and only the service sees every new card.

## 11. Requirements check

| Requirement | Where it is covered |
|---|---|
| Reference a card easily | 2, 7: number on card, head, transcript, search, CLI |
| A card waits for another | 3, 4 |
| Apple UX 1 Direct manipulation | Picked on the card's own menu; no dialog |
| Apple UX 2 Immediate feedback | Lines and state change on the card at once; "Copied" in place |
| Apple UX 3 Forgiveness | Unticking removes; "Don't wait" has Undo; nothing deleted |
| Apple UX 4 Visible next step | Composer note names what it waits for and "Don't wait" |
| Apple UX 5 No surprises | A card moves only when a card it names is Done; deleted ones hold |
| Apple UX 6 Ask late | Not applicable: no permission |
| Apple UX 7 Quiet notifications | Section 5: no notification on release |
| Apple UX 8 Plain wording | Section 7; no "dependency" or ids |

**Missing from the requirements:** numbering of existing cards (oldest first, at the first start of this build); whether Manager should create chains itself from one request (left to the Manager skill); the phone's picker is a sheet with the same rows, not drawn here.
