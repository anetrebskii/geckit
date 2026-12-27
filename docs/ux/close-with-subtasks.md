---
type: spec
status: draft
owner: Alex
created: 2026-12-27
---

# UX: a task closes only after its subtasks

## 1. Rule

A task is closed when it is Done or Archived. A task with a subtask still open, at any depth (a child, a child's child), cannot be closed. A subtask is a task started from it: the `from` link, "Parent T-40" on the card.

Opening a closed subtask again, in any way (the board, the menu, the status picker, a message sent to it, Manager, `geckit`), opens its closed parent too, and that parent opens its own, up the chain. Each parent takes the status the subtask moved to. Its work is not started again by itself: a parent's checklist goal waits for the person.

## 2. Entry points

Every place a person closes a task goes through one call in the window (`useChat.mark`): dragging cards to Done or Archived, the card and list menus (Mark as, Archive), the status picker in the conversation head, the phone's swipe, sheet and drawer. Several cards at once count as one close.

## 3. States

| State | What is seen |
|---|---|
| No subtask open | The task closes at once, as today. No question |
| A subtask open | The task stays where it was and a dialog asks |
| Dialog: Cancel, Escape or a click outside | Nothing changes |
| Dialog: confirm | The task and every open subtask get the chosen status |

## 4. The dialog

- Title: `Mark "<title>" Done with its subtasks?` or `Archive "<title>" with its subtasks?`; for several cards, `Mark 3 tasks Done with their subtasks?`.
- Text: `3 subtasks are still open. A task closes only after everything started under it, so they are marked Done too.` (`archived too` for Archive; `One subtask is` for one).
- A list of every subtask under it, closed ones included so the nesting reads right: status dot, task number, title, then project and status (`in progress`, `to do`, `blocked`, `asking you`, `working`, `done`, `archived`), indented by depth, as the "Started" list draws them.
- Buttons: `Cancel` (focused) and `Mark all Done` or `Archive all`.

## 5. Without a person

Manager and `geckit sessions mark` get the error `Close its subtasks first: T-41, T-43, T-44.` and close nothing. A checklist whose last item passes moves its task to Done only when no subtask is open; otherwise the task stays in progress until it is closed by hand.

## 6. Edge cases

- Deleted and hidden subtasks do not count.
- A loop of parent links is read once.
- A subtask closed while its parent is open changes nothing above it.
