# A parent task closes only after its subtasks

- Request: "Нельзя закрыть родительскую задачу, если хоть одна из дочерних, дочерних дочерних, не закрыта. При закрытии предложить закрыть все дочерние со списком и статусами. Переоткрытие дочерней автоматически открывает родительскую, рекурсивно." (day plan 2026-12-27, GeckIt)
- Checkout: /Users/alex/Projects/mine/geckit, branch main, no worktree
- Started: 2026-12-27

## Acceptance conditions

- Mark a task Done or Archived while a child or grandchild is open -> a dialog lists only open subtasks with their statuses; the task does not move until confirmed.
- Confirm -> the task and all its open subtasks get the chosen status.
- Cancel, Escape, click outside -> nothing changes.
- A task with no open subtasks -> closes at once, no dialog.
- Manager or the CLI closes a parent with an open subtask -> refused with `Close its subtasks first: T-..`.
- A closed subtask moves to any open status (any way, a sent message included) -> each closed parent up the chain moves to that status.
- Assumption: Archived counts as closed, like Done.
- Assumption: a reopened parent takes the subtask's new status and its checklist work is not restarted by itself.
- Assumption: a checklist that completes while subtasks are open leaves the task in progress.

## Progress

### 1. Prepare the UX document

- [x] Done
- Evidence: `docs/ux/close-with-subtasks.md`

### 2. Prepare the UI and test it

- [x] Done
- Evidence: `client/src/renderer/src/chat/CloseSubtasks.tsx`, styles in `styles.css` (`.close-subtasks-list`). Reviewed in the sidebar preview, light and dark, list and board. The first render indented a grandchild under the wrong child when its own parent was closed; fixed by listing the whole tree with statuses.

### 3. Write the feature code

- [x] Done
- Evidence: rule in `Sessions.mark`, `#openSubtasks`, `#goalsMet`, `archive` (`client/src/main/sessions/index.ts`); helper `openSubtasks` and `closedStatus` in `shared/task-links.ts`; `subtasks` flag through `chat:mark`, `chat:markPhone` and the remote link; `useChat.mark` takes one id or several. `npm run typecheck` clean, eslint clean on changed files.

### 4. Update the related distributed skills

- [x] Done
- Evidence: `skills/manage-worker-lifecycle/references/commands.md` notes the refusal and reopening; version 1 -> 2. `skill-tracking.test.ts` passes.

### 5. Update the feature list

- [x] Done
- Evidence: approved by Alex; entry in `docs/features.md` (Kanban section), evidence in `docs/feature-audit.md`.

### 6. Write unit tests

- [x] Done
- Evidence: `client/test/task-references.test.ts`, "closing a task with subtasks" (5 tests). Full suite: 215 files, 2633 tests passed.

### 7. Test the feature through UI tools

- [x] Done, with a stubbed backend
- Evidence: sidebar preview in Chrome through GeckIt Browser. Mark as > Done and Archive on a parent opened the dialog with 4 rows; Escape, Cancel closed it; confirm sent `mark("claude:parent", "archived", true)`; a task without subtasks sent `mark(id, "archived", false)` with no dialog. The service side (refusal, closing, reopening) is covered by the unit tests, not by the running app.

### 8. Test the final UI

- [x] Done, desktop only
- Evidence: light and dark reviewed. Not checked: the phone, whose swipe and long press need touch gestures the preview could not be driven with.

## Result

- Delivery: pushed directly to main at Alex's request.
- Remaining blockers: the phone and the real app not walked.
