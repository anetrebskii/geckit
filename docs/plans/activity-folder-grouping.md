# Group Activity tasks by folder

- Request: Group Activity by folder, label the view By project, and show the number of tasks in each project.
- Checkout: `/Users/alex/Projects/mine/geckit`, local `main`.
- Started: 2026-12-11.

## Acceptance conditions

- Select a day in Activity. By project shows each folder with its task count and totals for Typing, Dictation, Open, AI work and Messages, followed by its tasks.
- Folders with the same name stay separate and show their full paths. Tasks with no known folder appear under No folder.
- Select a task to view its history. All projects returns to the grouped report.
- Assumption: Folder grouping applies to the selected day's task report.

## Progress

- [x] Record folder grouping in the [Activity dashboard UX](../ux/time-tracker.md#activity-dashboard).
- [ ] Implement the grouping from the existing daily report and verify with the assistant status preview.
- [ ] Run desktop checks and rebuild the mobile bundle.
