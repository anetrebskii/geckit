# Feature Specification: Task numbers and tasks that start after others

**Feature Branch**: `040-task-references`

**Created**: 2026-12-03

**Status**: Draft

**Input**: User description: "Task numbers and start-after links between GeckIt board cards. Each card gets a service-generated number T-142 (one counter per service, never reused) usable in search, CLI and transcripts. A card can be set to start after other cards (After/Then); a planned card starts by itself through the slot queue when everything it waits for is Done. Behavior is decided in docs/ux/task-references.md, prototype docs/design/task-references.html."

The behaviour, states and exact wording are decided in [docs/ux/task-references.md](../../docs/ux/task-references.md); the layout is drawn in [docs/design/task-references.html](../../docs/design/task-references.html). Where this spec and the UX document disagree, the UX document is corrected first (constitution IV).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every task has a number the person can say and type (Priority: P1)

Every card on the board shows a short number before its title, `T-142`, also shown in the conversation header and on the phone. Pressing the number copies it. The person writes `T-142` in a message, in Slack or in another task's prompt, and finds the card again by typing the number in board search.

**Why this priority**: a name a person can type is needed before cards can refer to each other, and on its own it ends "the login one" and UUIDs in messages to Manager.

**Independent Test**: on a board with existing cards, start this build, confirm every card shows a distinct number, the oldest card has the lowest, a new task gets the next one, and searching `t142` finds T-142.

**Acceptance Scenarios**:

1. **Given** existing cards with no numbers, **When** GeckIt starts with this feature for the first time, **Then** every card gets a number, oldest first, starting at `T-1`.
2. **Given** the highest number given is T-144, **When** a new task is created (from New task, the CLI, Manager, a channel or a conversation started in a terminal that first appears on the board), **Then** it gets T-145.
3. **Given** T-144 was deleted, **When** the next task is created, **Then** it gets T-145; T-144 is never given again.
4. **Given** a card, **When** the person presses its number, **Then** `T-142` is copied and the number reads "Copied" for 1.5 s; its tooltip reads "Copy T-142".
5. **Given** a card's menu, **When** the person picks "Copy number", **Then** `T-142` is copied.
6. **Given** board search, **When** the person types `T-142`, `t142` or `142`, **Then** that card is found.
7. **Given** a transcript line containing `T-140` that belongs to a card on this computer, **Then** it is a link that opens that card; a number that is not a card here stays plain text.
8. **Given** the desktop, a paired phone and the CLI, **Then** all three show the same number for the same card.

---

### User Story 2 - A task starts by itself after the tasks it waits for (Priority: P1)

The person opens a card's menu, picks "Start after...", and ticks one or more cards in To do or In progress. The card then shows "After T-140 Fix login", and T-140 shows "Then T-142 Write tests". When every card it waits for reaches Done, the link goes away by itself and the card's held message goes through the existing slot queue, so the work starts without the person watching the board.

**Why this priority**: this is the problem the feature solves: the order of work is written once and GeckIt keeps it.

**Independent Test**: plan T-142 with a written message in To do, set it to start after T-140, move T-140 to Done, and confirm T-142 moves to In progress and starts (or shows "Waiting for a slot" when the limit is full), with no notification.

**Acceptance Scenarios**:

1. **Given** a card's menu, **When** the person picks "Start after...", **Then** a picker titled "Start after" opens with "Find a task" and the To do and In progress cards, newest first, number and title, linked ones ticked; Done cards and the card itself are not listed.
2. **Given** the picker, **When** the person ticks T-140, **Then** this card shows "After T-140 Fix login" and T-140 shows "Then T-142 Write tests" at once.
3. **Given** T-140 already waits for this card, **Then** the T-140 row is disabled and says "T-140 already waits for this one".
4. **Given** a card waits for three cards, **Then** its After line names the first open one in board order and "and 2 more", the tooltip lists all; a Then line with several reads "Then T-142 Write tests and 2 more".
5. **Given** a planned card in To do with a written message, **When** the last card it waits for reaches Done (by itself or by hand), **Then** the After and Then lines go, the card moves to In progress and goes through the queue rule: it starts, or shows "Waiting for a slot".
6. **Given** a planned card in To do without a message, **When** it is released, **Then** it stays in To do with no After line.
7. **Given** one of two cards it waits for reaches Done, **Then** the After line names the remaining one and nothing starts.
8. **Given** two cards it waits for reach Done in the same second, **Then** it is released once.
9. **Given** a released card, **When** a card it waited for is moved from Done back to In progress, **Then** nothing changes: the link stays released.
10. **Given** the picker, **When** the person unticks the last linked card, **Then** the lines go at once and held messages go through the queue rule.
11. **Given** there are no other cards in To do or In progress, **Then** the picker says "No tasks in To do or In progress."; a search with no match says "No task matches.".
12. **Given** a release, **Then** no notification, push, toast or channel message is sent.

---

### User Story 3 - Writing in a waiting task queues the message (Priority: P2)

In a card with an open link, the composer shows "Waits for T-140 Fix login. It goes when that is Done." with "Don't wait", and Send reads "Queue". The card's state line says "Waiting for T-140" where "Waiting for a slot" would stand. "Don't wait" removes every link of this card and lets the held messages go; it can be undone for 5 s.

**Why this priority**: without it, typing in a waiting card would either break the order silently or hold the message with no visible cause; the board path in Story 2 already delivers the main value.

**Independent Test**: in T-142 waiting for T-140, type and press Queue, confirm the message is held and the card says "Waiting for T-140"; press "Don't wait", confirm "Not waiting for T-140. Undo" for 5 s, press Undo and confirm the link returns.

**Acceptance Scenarios**:

1. **Given** a card with an open link, **Then** the composer note reads "Waits for T-140 Fix login. It goes when that is Done." (several: "Waits for T-140 Fix login and 1 more. It goes when they are Done.") and Send reads "Queue".
2. **Given** a planned card in To do, **When** the person presses Queue, **Then** the message is queued, the card moves to In progress and its state reads "Waiting for T-140".
3. **Given** a waiting card, **When** the person presses "Don't wait", **Then** every link of this card is removed, the note reads "Not waiting for T-140. Undo" for 5 s or until the next send, and held messages go through the queue rule after that.
4. **Given** "Not waiting for T-140. Undo", **When** the person presses Undo within 5 s, **Then** the links return and nothing has been sent.
5. **Given** "Don't wait" is pressed twice, **Then** links are removed once.

---

### User Story 4 - A task it waits for is deleted (Priority: P2)

When a card being waited on is deleted, the waiting card does not start. It reads "After a deleted task" in the needs-you tone and rises to Needs you, and its composer says "T-140 was deleted. Nothing starts until you decide." with "Don't wait" and "Start after...".

**Why this priority**: a deleted card was abandoned, not finished; starting work that assumed it would surprise the person. It is rare, so it follows the main flow.

**Independent Test**: set T-142 after T-140, delete T-140, confirm T-142 shows "After a deleted task", does not start, and starts after "Don't wait".

**Acceptance Scenarios**:

1. **Given** T-142 waits for T-140, **When** T-140 is deleted, **Then** T-142 shows "After a deleted task" in the needs-you tone, rises to Needs you, and nothing starts.
2. **Given** that state, **When** the person presses "Don't wait", **Then** the line goes and a held message goes through the queue rule.
3. **Given** that state, **When** the person picks another card in "Start after...", **Then** the After line names the new card.

---

### User Story 5 - Set the order when starting a task (Priority: P3)

New task has a "Start after" button beside Tags that opens the same picker. Start creates the card in In progress with its first message held ("Waiting for T-140"); Plan creates it in To do with the After line.

**Why this priority**: saves a step; linking right after creation already works.

**Independent Test**: in New task, pick T-140 in Start after, press Plan, and confirm a To do card with "After T-140 Fix login".

**Acceptance Scenarios**:

1. **Given** New task, **Then** the button reads "Start after" with no link, "After T-140" with one, "After 2 tasks" with more; it is not offered for a question.
2. **Given** Start after picked, **When** the person presses Start, **Then** a new card appears in In progress with "Waiting for T-140" and its first message queued.
3. **Given** Start after picked, **When** the person presses Plan, **Then** a new card appears in To do with the After line.

---

### User Story 6 - Manager and agents use numbers and links (Priority: P3)

Through the CLI, Manager and workers name a task by its number wherever an id is accepted, and set or clear links with `geckit sessions after <task> --on <task>...` and `--clear`. `sessions list` shows each task's number and links.

**Why this priority**: lets the person ask Manager "start T-143 after T-140", and lets agents reference tasks without UUIDs; the UI is complete without it.

**Independent Test**: run `geckit sessions after T-142 --on T-140`, see the After line on the card; run it the other way and see the refusal.

**Acceptance Scenarios**:

1. **Given** any `sessions` command that takes a task id, **When** given `T-142`, `t142` or `142`, **Then** it acts on that card.
2. **Given** `sessions after T-142 --on T-140 T-141`, **Then** T-142 waits for both and the card shows it.
3. **Given** T-140 already waits for T-142, **When** `sessions after T-140 --on T-142` runs, **Then** it prints "T-140 already waits for T-142." and changes nothing.
4. **Given** `sessions after T-142 --clear`, **Then** every link of T-142 is removed and held messages go through the queue rule.
5. **Given** `sessions list`, **Then** each task's number and the numbers it waits for are included.

### Edge Cases

- A card waits for itself, or A after B after A: refused in the picker (row disabled or not listed) and in the CLI.
- A card on a host that is not connected keeps its number and links; its Done arrives when the host is read again, and the waiting card is released then.
- A phone or remote client with an old list picks a card already Done: the service answers with the current list and the link is not made.
- A hidden card keeps its number and links; the After line still names it.
- A conversation started in a terminal gets its number when it first appears on the board.
- Manager conversations and questions get no "Start after..." and no "Copy number".
- Number width has no padding: `T-7`, `T-1420`.
- Links between cards of different paired GeckIt services cannot be made; the picker lists only this service's cards, hosts over SSH included.
- A Done card shows no After or Then line.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The service MUST give every task a number from one counter of its own, starting at 1, increasing by one, never reused after deletion.
- **FR-002**: At the first start with this feature, existing tasks MUST be numbered oldest first; each task created later MUST get its number when it first appears on the board, whatever created it.
- **FR-003**: A task's number MUST persist with the task across restarts, column moves, archive, hiding and resuming with another model, and MUST be the same on the desktop, paired phones, remote clients and the CLI.
- **FR-004**: Board cards, list rows, the conversation header and phone rows MUST show the number before the title as `T-<n>`, quieter than the title.
- **FR-005**: Pressing the number MUST copy `T-<n>` and show "Copied" for 1.5 s; the card menu MUST offer "Copy number".
- **FR-006**: Board search and every CLI argument that takes a task id MUST accept `T-142`, `t142` and `142`.
- **FR-007**: `T-<n>` in a transcript MUST be a link to that task when the number belongs to a task of this service, and plain text otherwise.
- **FR-008**: The person MUST be able to set which tasks a task starts after, from the card menu's "Start after..." picker and from New task, choosing among this service's To do and In progress tasks other than itself.
- **FR-009**: The service MUST refuse a link that would make a loop, in the picker and in the CLI.
- **FR-010**: A task with an open link MUST show an After line naming the first open task it waits for in board order, with "and N more"; a task waited on MUST show a Then line the same way. Done tasks show neither.
- **FR-011**: A held message in a task with an open link MUST NOT be sent; the task's state MUST read "Waiting for T-<n>" in place of "Waiting for a slot".
- **FR-012**: When every task it waits for reaches Done, the service MUST remove the links without notice; a To do task with a written message MUST move to In progress and go through the existing slot queue rule; a task without a message stays where it is.
- **FR-013**: A link once released MUST NOT come back when the task it named leaves Done.
- **FR-014**: When a task waited on is deleted, the waiting task MUST NOT start; it MUST show "After a deleted task" in the needs-you tone and rise to Needs you until the person removes the links or picks another task.
- **FR-015**: In a task with an open link, Send MUST read "Queue", the composer MUST show the note with "Don't wait", and "Don't wait" MUST remove every link of the task with Undo for 5 s or until the next send.
- **FR-016**: The CLI MUST provide `sessions after <task> --on <task>...` and `sessions after <task> --clear`, and `sessions list` MUST include each task's number and links.
- **FR-017**: Paired phones and remote clients MUST read and change numbers and links through the same client interface as other task changes, and see the same After, Then and waiting lines.
- **FR-018**: Numbering, linking and release MUST NOT produce notifications, pushes, toasts or channel messages.
- **FR-019**: All wording MUST match section 7 of docs/ux/task-references.md verbatim.

### Key Entities

- **Task number**: a positive integer the service gives a task once, shown as `T-<n>`; kept with the task's own record.
- **Number counter**: the service's last given number; only grows.
- **Start-after link**: a task and the task it waits for; open while the other is not Done, removed when released, by "Don't wait" or by unticking; marked lost when the other task is deleted. Stored on the waiting task only; the Then line is derived.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of tasks on the board have a distinct number after the first start, and no number is ever given twice, including after deletions and restarts.
- **SC-002**: The person can find any task by typing its number in board search in under 3 seconds.
- **SC-003**: A planned task with a message starts within the queue's usual 3 to 10 s pause after the last task it waits for reaches Done, without the person touching the board.
- **SC-004**: Zero tasks start while a task they wait for is open or was deleted.
- **SC-005**: Setting a link from a card takes one menu item, one tick, and under 5 seconds.
- **SC-006**: A link change appears on both cards where it was made without visible delay, and on a paired phone within the client's usual update time.

## Assumptions

- The forks in docs/ux/task-references.md section 10 are taken at their verdicts: `T-142` not `#142`, After/Then not Blocked by, planned tasks start by themselves, Send queues, a deleted task holds the waiting one, one counter in the service. Changing one moves the related story, not the others.
- Numbers are per service; numbers of another paired GeckIt are not resolved.
- The existing slot queue, card menu, New task, composer, board search, client interface and phone sheets are reused; the phone's picker is a sheet with the same rows, not drawn in the prototype.
- Out of scope (UX section 9): `#` numbers, per-project keys, a dependency graph, links between computers, starting on a goal rather than Done, notifications on start, Manager creating chains on its own.
- `specs/039-time-tracker` uses task numbers; it builds after this feature.
