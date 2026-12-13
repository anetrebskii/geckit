# Design: goal safeguards

2026-12-13 · [Spec](spec.md) · Ready for implementation

[UX](../../docs/ux/goal-safeguards.md) and [interactive layout](../../docs/design/goal-safeguards.html) cover the existing task board, open conversation and General settings on desktop and phone.

- FR1. Put the warning and the pause in the same conversation notice. Verify repeated checks with distinct reasons and duplicated observations.
- FR2. Keep native approval cards and carry sign-in actions in the pause notice. Verify that a returned browser tab does not dispatch while held.
- FR3–FR4. Use one shared preference with independent task allowances. Verify idle intervals, service restarts, saved holds and explicit Resume.

The task list reuses its existing status line. The conversation notice changes at state transitions. Reviewed the interactive prototype and the actual React notice with the app stylesheet in Chrome. Checked the warning and Resume behavior at desktop width, plus the paused and sign-in states at 390 × 844 in light and dark. The phone-width notice fits without horizontal clipping. The component preview used a synthetic service contract. Packaged app and live provider sign-in acceptance remain unverified.

Four service regressions cover failed checks, saved pauses, native Codex pause and resume, and suspension at a native question. The real tmux driver streams saved checks in its new fake-Claude integration test. The separate tmux trust-navigation test fails at the same assertion on the unchanged provider.

## Review, 2026-12-13

Options compared: an active-time limit alone, a turn or continuation count, token budgets, wall-clock limits, heuristic no-progress detection and the current combination. Token budgets and per-task weekly shares were ruled out because no provider reports them per task. Wall-clock limits charge waiting time. No-progress heuristics misfire on long legitimate work. A time limit alone is provider-independent and caps both incidents, but at about 15 requests a minute 30 minutes is still hundreds of rereads of a 240k context, so the failed-check rule, which stops a checker loop within minutes, stays. Sign-in pauses stop the exact blocker in both incidents. The combination was kept.

One change: a paused task's composer was disabled, so the only way back was Resume, which sends "continue" into the same loop. A message typed by the person now resumes the task with that message (`chat:resumeGoalSafeguard` with a message), while CLI, Manager, schedule, retry and queue sends stay held. Failed-check counting depends on the provider reporting checks: Claude Code does, and the earlier tmux integration test shows Claude Code (tmux) streaming saved checks; native Codex goals report none, so Codex relies on the time limit and sign-in pauses.
