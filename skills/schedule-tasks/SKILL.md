---
name: schedule-tasks
version: 1
description: Create, edit and inspect GeckIt scheduled jobs, CRON schedules, shortcuts and one-time prompts for workers and Manager. Use for current and previous versions, comparing changes, tracing Slack or Discord results, and checking timing or delivery.
---

# Manage GeckIt scheduled jobs

## Purpose

Inspect or schedule a worker assignment or Manager request saved as a GeckIt shortcut. Use the product scheduler, not an OS crontab or a provider-specific automation.

## Offering a follow-up

Before recommending specific future work, verify this turn. Use `GECKIT_SOURCE_CLI` when set. Take `session` from `{{said}} employees current` even if unassigned. Run `{{said}} sessions show --id <session> --last 1`. For a bare Claude UUID, also accept `plugin:claude-tmux:<UUID>` via the same lookup. Require matching `session.id`, `session.held` true and `session.state` equal to `working`.

Only then ask once whether to schedule it in the GeckIt calendar, giving timing and expected outcome. Skip unverified, already scheduled or declined offers. Wait for consent before saving.

## Inspect a job or channel update

For a read-only question, use [job versions and channel runs](references/schedules.md) on the computer that owns the schedule. Identify the job by ID. Report the current version, the requested differences or the version that produced a specific result. Stop after inspection. Never run or edit a job to answer a history question.

## Inputs for creating or changing a job

Establish the requested outcome, project, frequency, local time, execution computer and timezone. Choose worker execution for substantive work or Manager execution for coordination. Read [schedule commands and semantics](references/schedules.md) before saving.

## Work

1. Check capabilities, projects, employees and existing shortcuts. Compare outcome, project, target, timetable and employee before creating anything. Edit the matching shortcut when the person is revising it. Do not duplicate a schedule because its title differs.
2. Read `schedulerTimeZone` from local Manager capabilities or the target details in product capabilities. CRON uses that computer's local timezone. Use it for an unqualified local time once you know which computer will execute the shortcut. Clarify a conflicting or ambiguous time and account for daylight-saving changes.
3. Read [how to describe scheduled work](references/describe-work.md). Write the prompt as context only, in sections, and every step as a checklist item, never both. Write the items by `{{checklistsSkill}}` from {{checklistsPath}}. Make every push and publication its own review-checked item. For a worker, select an active employee or unassigned scope, enabled provider and requested execution settings. For Manager, use `none` as employee and `--target manager`. Worker goal, provider and model fields do not apply. Manager chooses task cards and assignees at run time using `{{lifecycleSkill}}` from {{lifecyclePath}}, honoring any choices in the request. Creating a Manager shortcut does not enable Manager.
4. Use a built-in timetable when it expresses the request; otherwise save a numeric five-field CRON expression. For a one-time request, save a Scheduled prompt with `--at`. On creation pass `--vary off` for a fixed time, or `--vary on` when the person accepts a variable start.
5. Keep unaffected fields and enabled state during edits. Inspect the saved shortcut after Add, Edit, Pause or Resume. Verify the target, prompt, checklist items and their checks, project, expression, execution settings and actual scheduler timezone.
6. Explain missed-run and overlap behavior before promising exact delivery. The app must run for dispatch. After downtime it can dispatch one overdue run. A repeating shortcut skips a timed occurrence while its own previous run is busy. Enabling or changing a timetable starts a new baseline.
7. Do not invoke Run merely to test saving: it executes real work. Run only when the person requested immediate execution. A saved shortcut proves configuration, not successful execution or external delivery.

## Unknowns

Ask when the requested frequency, time or target cannot be determined from the request and current configuration. If the requested cadence cannot be expressed, state the limitation. When capabilities restrict shortcut writes, direct the person to a Manager thread with configuration access. If a Manager-target shortcut is saved while Manager is disabled, report that dependency.

## Output

After saving, reply in the person's language with shortcut ID, current version when available, target, project, timetable in words and its timezone, enabled state and completion condition. Label configuration verification separately from an observed run. Report any unresolved execution dependency.

## Verification

Read the saved shortcut from GeckIt, compare every requested field and confirm no duplicate was introduced. If an immediate run was authorized, inspect its dispatch receipt and worker or Manager result separately; do not call acceptance a completed job.
