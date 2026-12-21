# Feature specification — Shortcut and repeating job versions

2026-12-21 · 045-cron-versions · Requested for GeckIt

## User scenarios and testing

1. US1 (P1). As an operator I can inspect successive definitions of a manual shortcut or repeating job. Save a schedule, run it, edit it twice, restart and see three ordered definitions. A failed edit leaves the last version intact.
2. US2 (P1). As a channel reader I can tell which definition produced a result. Edit a running job and see the earlier number on that result and the next number on a subsequent result.

## Functional requirements

- FR1. Track each manual shortcut and repeating job independently from v1, including existing jobs. Retain prompt, timetable, destination and execution settings through restart for the life of the job.
- FR4. Show the current saved number when editing a manual shortcut or repeating job, including while an edit is unsaved.
- FR2. Advance once per changed definition, including pauses. Ignore identical saves and run bookkeeping.
- FR3. Start each channel announcement and result with the version captured when the run began. Preserve original result content. One-time prompts stay unversioned.

## Success criteria and assumptions

All saved revisions of an active job are retrievable in order. Two runs of one definition show the same version even across restarts. Coverage includes cron expressions and calendar recurrence, manual launches of repeating jobs, workers and Manager. No reconstruction of edits before tracking began.

## US3 (P1) — Inspect edits

FR5. From an existing manual shortcut or repeating job, inspect saved changes newest first on desktop and phone. Each entry shows the version, recorded time and fields changed since the preceding version. Read the differences inline, with unchanged text shown once, removed words struck through and additions highlighted. Show the first recorded definition as plain text. Closing preserves draft edits. No job runs or changes as a result of inspection.
