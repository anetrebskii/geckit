# Per-task goal safeguards

- US1 / FR1. Warn at three failed goal checks on the same unmet result. Pause at five. Duplicate snapshots, tool calls and reason changes do not count as progress. Passing or changing the item starts a fresh count.
- US2 / FR2. A native approval or question keeps its existing answer card and suspends the clock. Pause a goal when it issues a GeckIt browser-tab sign-in handoff or the provider requires sign-in. Show the action owed and preserve the browser link for its lifetime.
- US3 / FR3. Limit each task's active goal work to a shared setting independently. Default to 30 minutes, with a No limit option. Accumulate across turns and checklist items. Service downtime and time waiting for a person do not count.
- FR4. The service persists a pause before interrupting. Automatic work and queued messages wait. Resume starts a new allowance and preserves the work. A message the person sends from the composer of a paused task resumes it and replaces the default continuation; nothing automatic can resume it. A completed browser sign-in can supply the continuation after Resume.
- SC1. Offline driver tests cover warning, pause, approvals, elapsed work, queued messages, explicit Resume and restart.
