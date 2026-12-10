# Faster conversation listings

- Request: optimize Codex, Claude, and the Claude Code tmux plugin.
- Checkouts: `geckit` and `geckit-claude-tmux`, both on `main`.
- Started: 2026-12-01.

## Acceptance conditions

- Refresh the board with existing Codex sessions and obtain their indexed metadata promptly. Preserve scan-and-repair for unindexed sessions and allow older Codex versions to keep listing.
- Refresh Claude conversations twice and reuse unchanged summaries. Appended, replaced, removed, and newly created files must be reflected in the next listing.
- Start GeckIt with Claude Code (tmux) enabled. Show eligible conversations before historical background tasks are reconstructed, then update their statuses as discovery completes. Preserve compatibility between old hosts and new plugins, and new hosts and old plugins.
- Assumption: cards can render before historical background-task enrichment. Existing snapshots remain visible while refreshes are in flight.

## Progress

1. UX specification. Existing refresh and board controls apply. No new controls or copy are required.
2. UI prototype. Existing renderer and layouts apply.
3. Implementation. Codex lists from its state database and runs a throttled repair off the board's critical path. Claude reuses summaries when the transcript is unchanged. The tmux provider filters to eligible conversations before parsing summaries and discovers background tasks in batches after listing.
4. Distributed skills. Existing commands apply.
5. Feature list. This optimizes existing provider support.
6. Automated verification covers Codex fallback and repair, Claude transcript changes, and early tmux summaries with deferred task status. The plugin test covers older callers that request inline task status.
7. The desktop and headless service builds succeeded. An isolated run of the built service verified a real Codex rollout, an edited Claude transcript, tmux ownership filtering, and completed task hydration.
8. The running desktop was left in use. Measurements cover provider listing and the service boundary.

## Timings

| Operation | Before | After |
| --- | ---: | ---: |
| Codex listing RPC across 26 active projects | 8.75–9.50 s | 0.56–0.60 s |
| Warm Claude summary listing across 26 projects | 268–389 ms | 11–12 ms |
| Cold tmux listing across 26 projects | 16.76 s for rows with task status | 268 ms for summaries, 549 ms for the first task batch |

Codex returned the same 1,543 IDs across 16 pages in both modes. The Claude benchmark returned the same 513 rows. The tmux benchmark returned 508 eligible summaries with task discovery deferred. These timings measure provider work without measuring the on-screen spinner.

## Result

The GeckIt and Claude Code (tmux) changes ship through their respective main branches. The installed desktop and plugin pick up the changes on update.

GeckIt passed 2,354 tests with 11 skipped. TypeScript and lint for the changed files passed. Repository-wide lint reported 43 issues in five unchanged build scripts.

The tmux suite passed 65 of 66 tests. The remaining test checks whether the fake terminal recorded ignored trust navigation. It failed on the same assertion in an unmodified checkout.
